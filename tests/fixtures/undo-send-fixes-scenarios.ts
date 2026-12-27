/** Escenarios de los arreglos de «Deshacer envío». Uso: bun run <este archivo> <escenario>. */
import { strict as assert } from 'node:assert';
import {
  A, B, GROUP, accountReset, blockQueue, clock, debounce, deferList, lock,
  mentionDrafts, mount, net, reply, rust, selectConversation, sent, settle, unlock, undo,
  windowTarget,
} from './undo-send-fixes-harness';
import type { MentionEntry } from '../../src/scripts/mentions-compose';

const ANA: MentionEntry = { start: 5, end: 16, label: '@Ana Torres', jid: '34611000001@s.whatsapp.net' };
const LUIS: MentionEntry = { start: 0, end: 10, label: '@Luis Vega', jid: '900000000000002@lid' };
const texts = (): string[] => sent().map((params) => params.text);
const TIMEOUT = Symbol('timeout');

async function within(ms: number, work: Promise<unknown>): Promise<number | typeof TIMEOUT> {
  const start = Date.now();
  const timer = new Promise<typeof TIMEOUT>((done) => { setTimeout(() => done(TIMEOUT), ms); });
  const result = await Promise.race([work.then(() => Date.now() - start), timer]);
  return result;
}

export const scenarios: Record<string, () => Promise<void>> = {
  async 'bloqueo-wa-sin-respuesta'() {
    const app = await mount();
    rust.hang = true;
    await app.press('lento');
    assert.deepEqual(texts(), []);
    const elapsed = await within(700, undo.releaseAllSends());
    assert.notEqual(elapsed, TIMEOUT, 'Bloquear no debe esperar a la respuesta de la red');
    assert.ok((elapsed as number) < 350, `debe entregar y volver en ~300 ms, tardó ${String(elapsed)}`);
    assert.deepEqual(texts(), ['lento'], 'el texto ya se entregó a waSendText');
    await lock();
    assert.equal(rust.saved(A), '', 'un mensaje ya entregado no vuelve como borrador');
    await unlock();
    await app.open(A);
    await debounce();
    assert.equal(app.controller.getDraft(A), '');
    assert.deepEqual(texts(), ['lento']);
  },

  async 'bloqueo-cola-ocupada'() {
    const app = await mount();
    const unblock = blockQueue();
    await app.press('en cola');
    assert.deepEqual(texts(), []);
    assert.equal(rust.saved(A), 'en cola');
    const elapsed = await within(900, undo.releaseAllSends());
    assert.notEqual(elapsed, TIMEOUT, 'Bloquear no debe esperar a que termine la subida');
    assert.ok((elapsed as number) >= 250 && (elapsed as number) < 500,
      `debe esperar como mucho ~300 ms, tardó ${String(elapsed)}`);
    assert.deepEqual(texts(), [], 'lo que sigue en la cola no se ha enviado');
    await lock();
    assert.equal(rust.saved(A), 'en cola', 'el bloqueo no borra el borrador guardado');
    await unblock();
    await clock.advance(60_000);
    await debounce();
    assert.deepEqual(texts(), [], 'lo que quedó en la cola no se envía tras bloquear');
    await unlock();
    await app.open(A);
    await debounce();
    assert.equal(app.controller.getDraft(A), 'en cola');
  },

  async 'bloqueo-ya-entregado'() {
    const app = await mount();
    await app.press('ya');
    await clock.advance(5000);
    await debounce();
    assert.deepEqual(texts(), ['ya']);
    assert.equal(rust.saved(A), '');
    await lock();
    await unlock();
    await app.open(A);
    await debounce();
    assert.equal(app.controller.getDraft(A), '');
    assert.deepEqual(texts(), ['ya']);
  },

  async 'menciones-deshacer-con-texto-nuevo'() {
    selectConversation({ jid: GROUP, name: 'Grupo', kind: 'group' });
    mentionDrafts.clearAll();
    const { createMentionComposer } = await import('../../src/scripts/mentions-composer.svelte.ts');
    const restaurado = 'hola @Ana Torres ';
    const nuevo = '@Luis Vega mira';
    const joined = `${restaurado}\n${nuevo}`;
    const shiftedLuis: MentionEntry = {
      ...LUIS, start: restaurado.length + 1, end: restaurado.length + 1 + LUIS.label.length,
    };
    mentionDrafts.save(GROUP, nuevo, [LUIS]);
    let text = nuevo;
    const mention = createMentionComposer({
      getText: () => text, editing: () => false, getArea: () => null,
      setText: (value) => { text = value; },
    });
    // Lo que hace el controlador al deshacer: guarda las menciones del texto combinado.
    mentionDrafts.save(GROUP, joined, [ANA, shiftedLuis]);
    windowTarget.dispatchEvent(new CustomEvent('wa-draft-restored', { detail: { replace: true } }));
    text = joined;
    mention.observe(joined);
    assert.deepEqual(mentionDrafts.load(GROUP, joined), [ANA, shiftedLuis]);
    const outgoing = mention.outgoing();
    assert.deepEqual(outgoing.mentions, [ANA.jid, LUIS.jid]);
    assert.ok(outgoing.text.includes('@34611000001'));
    assert.ok(outgoing.text.includes('@900000000000002'));
    assert.ok(!outgoing.text.includes('@Ana Torres'));
    mention.destroy();
  },

  async 'edicion-deshacer-sale-con-borrador-combinado'() {
    const { loadComposerModules, loadHarnessRuntime } = await import('./composer-harness');
    const runtime = await loadHarnessRuntime();
    const modules = await loadComposerModules();
    const { createMentionComposer } = await import('../../src/scripts/mentions-composer.svelte.ts');
    selectConversation({ jid: GROUP, name: 'Grupo', kind: 'group' });
    mentionDrafts.clearAll();
    const inicial = 'viejo @Ana Torres ';
    const inicialAnas: MentionEntry[] = [{ ...ANA, start: 6, end: 17 }];
    const combinado = `deshecho\n${inicial}`;
    const combinadas: MentionEntry[] = [{ ...ANA, start: 6 + 'deshecho\n'.length, end: 17 + 'deshecho\n'.length }];
    mentionDrafts.save(GROUP, inicial, inicialAnas);
    const text = runtime.box(inicial);
    const editing = runtime.box<ReturnType<typeof reply> | null>(reply('m2', GROUP, { text: 'mensaje en edición', from_me: true }));
    const draft = runtime.box(inicial);
    const mention = createMentionComposer({
      getText: () => text.value, editing: () => editing.value !== null, getArea: () => null,
      setText: (value) => { text.value = value; },
    });
    mention.observe(text.value);
    let controller!: ReturnType<typeof modules.editing.createComposerEditing>;
    const root = runtime.effectRoot(() => {
      controller = modules.editing.createComposerEditing({
        editing: () => editing.value,
        getText: () => text.value,
        setText: (value: string) => {
          text.value = value;
          if (!editing.value) (mention as unknown as { reload?: (next: string) => void }).reload?.(value);
        },
        getDraft: () => draft.value,
        getArea: () => null,
        autosize: () => {},
        stopTyping: () => {},
        closeMenus: () => {},
        save: () => Promise.resolve(true),
      });
      modules.editing.watchDraftRestore({
        getText: () => text.value,
        isEditing: () => editing.value !== null,
        getDraft: () => draft.value,
        setText: (value: string) => { text.value = value; },
        autosize: () => {},
      });
    });
    runtime.flushSync();
    await settle();
    assert.equal(text.value, 'mensaje en edición');
    mention.observe(text.value);
    // Deshacer mientras se edita otro mensaje: el controlador guarda el borrador combinado.
    draft.value = combinado;
    mentionDrafts.save(GROUP, combinado, combinadas);
    windowTarget.dispatchEvent(new CustomEvent('wa-draft-restored', { detail: { replace: true } }));
    runtime.flushSync();
    await settle();
    assert.equal(text.value, 'mensaje en edición', 'durante la edición no se toca el cuadro');
    // Al salir de la edición se ve el borrador ya combinado, con sus menciones.
    editing.value = null;
    runtime.flushSync();
    await settle();
    mention.observe(text.value);
    assert.equal(text.value, combinado);
    assert.deepEqual(mentionDrafts.load(GROUP, combinado), combinadas);
    const outgoing = mention.outgoing();
    assert.deepEqual(outgoing.mentions, [ANA.jid]);
    assert.ok(outgoing.text.includes('@34611000001'));
    assert.equal(controller.saving, false);
    mention.destroy();
    root();
    runtime.flushSync();
  },

  async 'historial-reten-borrador-antes-de-esperar'() {
    const app = await mount();
    net.around = async () => ({ messages: [reply('old', A, { from_me: false, text: 'viejo' })], next_before: null, pinned: null });
    assert.equal(await app.controller.around('old'), true);
    assert.equal(app.controller.historical, true);
    const deferred = deferList();
    await app.press('hola @Ana Torres ', [ANA]);
    // El compositor ya vació el cuadro; la caída en esta espera no puede perder el texto.
    await debounce();
    assert.equal(rust.saved(A), 'hola @Ana Torres ');
    assert.deepEqual(rust.drafts.get(A)?.mentions.map((entry) => entry.jid), [ANA.jid]);
    assert.deepEqual(texts(), []);
    deferred.resolve();
    await settle();
    await debounce();
    assert.deepEqual(undo.pendingUndo(A), { seconds: 5 });
    assert.deepEqual(app.controller.messages.map((message) => [message.text, message.status]), [
      ['hola @34611000001 ', 'pending'],
    ]);
    await clock.advance(5000);
    await debounce();
    assert.deepEqual(texts(), ['hola @34611000001 ']);
    assert.equal(rust.saved(A), '');
    assert.equal(undo.pendingUndo(A), null);
  },

  async 'historial-error-libera-borrador'() {
    const app = await mount();
    net.around = async () => ({ messages: [reply('old', A, { from_me: false, text: 'viejo' })], next_before: null, pinned: null });
    assert.equal(await app.controller.around('old'), true);
    const deferred = deferList();
    await app.press('texto que falla');
    await debounce();
    assert.equal(rust.saved(A), 'texto que falla');
    await app.open(B);
    deferred.resolve();
    await settle();
    await debounce();
    assert.equal(rust.saved(A), '', 'la salida por error suelta el borrador retenido');
    assert.equal(undo.pendingUndo(A), null);
    await clock.advance(60_000);
    await debounce();
    assert.deepEqual(texts(), [], 'el mensaje fallido no se envía al vencer');
  },

  async 'historial-cambio-de-cuenta-no-reecribe'() {
    const app = await mount();
    net.around = async () => ({ messages: [reply('old', A, { from_me: false, text: 'viejo' })], next_before: null, pinned: null });
    assert.equal(await app.controller.around('old'), true);
    const deferred = deferList();
    await app.press('de la cuenta vieja');
    await debounce();
    assert.equal(rust.saved(A), 'de la cuenta vieja');
    await accountReset();
    deferred.resolve();
    await settle();
    await debounce();
    await clock.advance(60_000);
    assert.deepEqual(texts(), []);
    assert.equal(rust.drafts.size, 0, 'nada de la cuenta anterior vuelve al almacén');
    assert.equal(undo.pendingUndo(A), null);
  },

  async 'historial-cierre-guarda-borrador'() {
    const app = await mount();
    net.around = async () => ({ messages: [reply('old', A, { from_me: false, text: 'viejo' })], next_before: null, pinned: null });
    assert.equal(await app.controller.around('old'), true);
    const deferred = deferList();
    await app.press('hola @Ana Torres ', [ANA]);
    await debounce();
    assert.equal(rust.saved(A), 'hola @Ana Torres ');
    await app.stop();
    await clock.advance(60_000);
    deferred.resolve();
    await settle();
    await debounce();
    assert.deepEqual(texts(), []);
    assert.equal(rust.saved(A), 'hola @Ana Torres ');
    assert.deepEqual(rust.drafts.get(A)?.mentions.map((entry) => entry.jid), [ANA.jid]);
  },
};

const name = process.argv[2] ?? '';
const run = scenarios[name];
if (!run) throw new Error(`escenario desconocido: ${name}`);
try {
  await run();
  console.log(`ok ${name}`);
  process.exit(0);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
