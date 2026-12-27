/** Escenarios de «Deshacer envío» (D1–D8). Uso: bun run <este archivo> <escenario>. */
import { strict as assert } from 'node:assert';
import {
  A, B, accountReset, clock, connection, debounce, loadUndo, lock, mediaUi, mentionDrafts, mount, out,
  reply, rust, selectConversation, sendTurn, sent, settle, storage, unlock, windowTarget,
} from './undo-send-harness';
import type { MentionEntry } from '../../src/scripts/mentions-compose';

const ANA: MentionEntry = { start: 5, end: 9, label: '@Ana', jid: '34600000001@s.whatsapp.net' };
const BETO: MentionEntry = { start: 0, end: 5, label: '@Beto', jid: '34600000002@s.whatsapp.net' };
const texts = (): string[] => sent().map((params) => params.text);
type App = Awaited<ReturnType<typeof mount>>;
const bubbles = (app: App): [string | null, string | null][] =>
  app.controller.messages.map((message) => [message.text, message.status]);
/** Retiene la cola del chat, como una subida de archivo en curso. */
function blockQueue(): () => Promise<void> {
  let open!: () => void;
  void sendTurn(A, () => new Promise<void>((done) => { open = done; }));
  return async () => { open(); await settle(); };
}
async function setup() {
  selectConversation(null);
  const undo = await loadUndo();
  return { undo, app: await mount() };
}

export const scenarios: Record<string, () => Promise<void>> = {
  async 'd1-pendiente'() {
    const { undo, app } = await setup();
    let changes = 0;
    undo.onUndoChange(() => { changes += 1; });
    await app.press('hola');
    assert.deepEqual(bubbles(app), [['hola', 'pending']]);
    assert.deepEqual(undo.pendingUndo(A), { seconds: 5 });
    await clock.advance(1000);
    assert.deepEqual(undo.pendingUndo(A), { seconds: 4 });
    assert.ok(changes >= 2, 'la cuenta atrás debe avisar a la vista');
    await clock.advance(3999);
    assert.deepEqual(texts(), [], 'nada llega al sidecar antes del plazo');
    await clock.advance(1);
    assert.deepEqual(texts(), ['hola']);
    assert.equal(undo.pendingUndo(A), null);
    assert.deepEqual(bubbles(app), [['hola', 'sent']]);
    assert.equal(rust.saved(A), '');
  },

  async 'd2-deshacer-con-mencion-cita-y-enlace'() {
    const { undo, app } = await setup();
    const session = await import('../../src/scripts/link-preview-session.ts');
    const preview = { token: 'tok', url: 'https://example.com/x', domain: 'example.com', title: 'T', description: '' };
    session.setOutgoingLinkPreview(A, preview as never);
    const quoted = reply('cita', A, { from_me: false, text: 'pregunta' });
    app.controller.setReply(quoted);
    let restored = 0;
    windowTarget.addEventListener('wa-draft-restored', (event) => {
      if ((event as CustomEvent<{ replace?: boolean }>).detail?.replace) restored += 1;
    });
    const display = 'hola @Ana https://example.com/x';
    await app.press(display, [ANA]);
    assert.deepEqual([app.controller.replyTo], [null]);
    session.clearLinkPreviewSession();
    assert.equal(undo.undoSend(A), true);
    await settle();
    assert.deepEqual(bubbles(app), []);
    assert.equal(app.controller.getDraft(A), display);
    assert.deepEqual(mentionDrafts.load(A, display), [ANA]);
    assert.equal(app.controller.replyTo?.id, quoted.id);
    assert.equal(session.cachedLinkPreview(A, preview.url)?.preview?.token, 'tok');
    assert.equal(restored, 1, 'el compositor debe enterarse aunque su cuadro no esté vacío');
    await clock.advance(60_000);
    await debounce();
    assert.deepEqual(texts(), []);
    assert.equal(rust.saved(A), display);
    assert.equal(undo.undoSend(A), false);
  },

  async 'envio-completo-menciones-cita-enlace'() {
    const { app } = await setup();
    const session = await import('../../src/scripts/link-preview-session.ts');
    session.setOutgoingLinkPreview(A, { token: 'tok', url: 'https://example.com/x', domain: 'example.com', title: 'T', description: '' } as never);
    const quoted = reply('cita', A, { from_me: false });
    app.controller.setReply(quoted);
    await app.press('hola @Ana https://example.com/x', [ANA]);
    await clock.advance(5000);
    const [params] = sent();
    assert.equal(sent().length, 1);
    assert.equal(params!.text, 'hola @34600000001 https://example.com/x');
    assert.deepEqual(params!.mentions, [ANA.jid]);
    assert.equal(params!.reply_to, quoted.id);
    assert.equal(params!.link_preview_token, 'tok');
  },

  async 'd2-texto-nuevo-durante-la-espera'() {
    const { undo, app } = await setup();
    await app.press('hola @Ana', [ANA]);
    await app.type('@Beto mira', [BETO]);
    assert.equal(undo.undoSend(A), true);
    await debounce();
    const joined = 'hola @Ana\n@Beto mira';
    const entries = [ANA, { ...BETO, start: 10, end: 15 }];
    assert.equal(app.controller.getDraft(A), joined);
    assert.deepEqual(mentionDrafts.load(A, joined), entries);
    assert.deepEqual(rust.drafts.get(A), { chat_jid: A, text: joined, mentions: entries });
  },

  async 'texto-nuevo-se-queda-al-enviar'() {
    const { app } = await setup();
    await app.press('primero');
    await app.type('a medias');
    await debounce();
    assert.equal(rust.saved(A), 'primero\na medias');
    await clock.advance(5000);
    await debounce();
    assert.deepEqual(texts(), ['primero']);
    assert.equal(app.controller.getDraft(A), 'a medias');
    assert.equal(rust.saved(A), 'a medias');
  },

  async 'd3-apagado-como-hoy'() {
    storage.set('undo-send', 'off');
    selectConversation(null);
    const app = await mount();
    await app.press('ya');
    assert.deepEqual(texts(), ['ya']);
    assert.equal(rust.saved(A), '');
    assert.deepEqual(bubbles(app), [['ya', 'sent']]);
    await app.press('otra');
    assert.deepEqual(texts(), ['ya', 'otra']);
  },

  async 'd3-diez-y-veinte-segundos'() {
    const { undo, app } = await setup();
    for (const seconds of [10, 20]) {
      storage.set('undo-send', String(seconds));
      await app.press(`plazo ${seconds}`);
      assert.deepEqual(undo.pendingUndo(A), { seconds });
      await clock.advance(seconds * 1000 - 1);
      assert.ok(!texts().includes(`plazo ${seconds}`));
      await clock.advance(1);
      assert.ok(texts().includes(`plazo ${seconds}`));
    }
  },

  async 'd4-dos-seguidos'() {
    const { undo, app } = await setup();
    await app.press('uno');
    await app.press('dos');
    assert.deepEqual(texts(), ['uno'], 'el segundo libera el primero al momento');
    assert.deepEqual(undo.pendingUndo(A), { seconds: 5 });
    assert.equal(rust.saved(A), 'dos');
    assert.equal(undo.undoSend(A), true);
    assert.equal(undo.undoSend(A), false, 'solo se deshace el último');
    await clock.advance(60_000);
    assert.deepEqual(texts(), ['uno']);
    assert.equal(app.controller.getDraft(A), 'dos');
  },

  async 'd4-archivo-reenvio-y-nota'() {
    const { undo, app } = await setup();
    await app.press('antes del archivo');
    mediaUi.dropped = [{ batchId: 'b', index: 0, name: 'x.pdf', kind: 'document', size: 1, preview: null }];
    void app.controller.sendDropped('document');
    await settle();
    assert.deepEqual(out.map((call) => call.name), ['sendText', 'sendDropped']);
    await app.press('antes del reenvío');
    await sendTurn(A, () => { out.push({ name: 'forward', params: null }); });
    await settle();
    assert.deepEqual(out.slice(2).map((call) => call.name), ['sendText', 'forward']);
    await app.press('antes de la nota');
    void undo.releaseSend(A);
    assert.equal(texts().at(-1), 'antes de la nota', 'liberar entrega en el acto');
    await clock.advance(60_000);
    assert.equal(texts().length, 3);
  },

  async 'd4-otro-chat-no-libera'() {
    const { undo, app } = await setup();
    await app.press('para Ana');
    await app.open(B);
    await app.press('para Beto');
    assert.deepEqual(texts(), []);
    assert.ok(undo.pendingUndo(A));
    assert.ok(undo.pendingUndo(B));
    await clock.advance(5000);
    assert.deepEqual(sent().map((p) => [p.chat_jid, p.text]), [[A, 'para Ana'], [B, 'para Beto']]);
  },

  async 'd5-cambiar-de-chat-y-volver'() {
    const { undo, app } = await setup();
    await app.press('sigue su plazo');
    await app.open(B);
    windowTarget.dispatchEvent(new CustomEvent('shell-view-changed'));
    await app.open(A);
    await debounce();
    assert.equal(app.controller.getDraft(A), '', 'el borrador guardado no vuelve al cuadro: se enviaría dos veces');
    assert.deepEqual(bubbles(app), [['sigue su plazo', 'pending']]);
    await app.open(B);
    await clock.advance(5000);
    assert.deepEqual(sent().map((p) => p.chat_jid), [A]);
    assert.equal(undo.pendingUndo(A), null);
    assert.equal(rust.saved(A), '');
  },

  async 'd5-bloquear-a-mano'() {
    const { undo, app } = await setup();
    await app.press('antes de bloquear');
    await undo.releaseAllSends();
    assert.deepEqual(texts(), ['antes de bloquear']);
    await lock();
    await clock.advance(60_000);
    await unlock();
    await app.open(A);
    await debounce();
    assert.equal(texts().length, 1);
    assert.equal(rust.saved(A), '');
    assert.equal(app.controller.getDraft(A), '');
  },

  async 'd5-bloqueo-desde-rust'() {
    const { undo, app } = await setup();
    await app.press('hola @Ana', [ANA]);
    await lock();
    await clock.advance(60_000);
    assert.deepEqual(texts(), [], 'bloqueada, Rust rechazaría el envío: no se intenta');
    assert.equal(undo.pendingUndo(A), null);
    assert.equal(rust.saved(A), 'hola @Ana');
    await unlock();
    await app.open(A);
    await debounce();
    assert.equal(app.controller.getDraft(A), 'hola @Ana');
    await clock.advance(60_000);
    assert.deepEqual(texts(), []);
  },

  async 'd5-sin-conexion'() {
    const { app } = await setup();
    await connection('disconnected');
    await app.press('sin red');
    assert.deepEqual(bubbles(app), [['sin red', 'pending']]);
    await clock.advance(5000);
    assert.deepEqual(texts(), []);
    assert.deepEqual(bubbles(app), [['sin red', 'failed']]);
    assert.match(app.controller.actionError, /Sin conexión/);
    await connection('connected');
    app.controller.retryMessage(app.controller.messages[0]!);
    await settle();
    assert.deepEqual(texts(), ['sin red']);
  },

  async 'd6-caida-sin-aviso'() {
    const { app } = await setup();
    await app.press('hola @Ana', [ANA]);
    assert.deepEqual(rust.drafts.get(A), { chat_jid: A, text: 'hola @Ana', mentions: [ANA] });
    assert.deepEqual(texts(), []);
  },

  async 'd6-cerrar-la-app'() {
    const { app } = await setup();
    await app.press('hola @Ana', [ANA]);
    await app.type('@Beto mira', [BETO]);
    await app.stop();
    await clock.advance(60_000);
    assert.deepEqual(texts(), []);
    const joined = 'hola @Ana\n@Beto mira';
    const entries = [ANA, { ...BETO, start: 10, end: 15 }];
    assert.deepEqual(rust.drafts.get(A), { chat_jid: A, text: joined, mentions: entries });
    mentionDrafts.clearAll();
    selectConversation(null);
    const restarted = await mount();
    await debounce();
    assert.equal(restarted.controller.getDraft(A), joined);
    assert.deepEqual(mentionDrafts.load(A, joined), entries);
    assert.equal(restarted.controller.replyTo, null);
  },

  async 'd6-se-borra-solo-al-entregar'() {
    const { app } = await setup();
    const unblock = blockQueue();
    await app.press('en cola');
    await clock.advance(5000);
    await debounce();
    assert.deepEqual(texts(), []);
    assert.equal(rust.saved(A), 'en cola', 'vencido el plazo pero sin turno: aún no se entregó');
    rust.hang = true;
    await unblock();
    assert.deepEqual(texts(), ['en cola']);
    assert.equal(rust.saved(A), '', 'entregado: no debe volver como borrador aunque no haya respuesta');
  },

  async 'd7-cambio-de-cuenta'() {
    const { undo, app } = await setup();
    const unblock = blockQueue();
    await app.press('en cola');
    await clock.advance(5000);
    await app.open(B);
    await app.press('retenido');
    await accountReset();
    assert.equal(undo.pendingUndo(B), null);
    assert.equal(undo.undoSend(B), false);
    await unblock();
    await clock.advance(60_000);
    await debounce();
    assert.deepEqual(texts(), []);
    assert.equal(rust.drafts.size, 0, 'nada de la cuenta anterior vuelve al almacén');
  },

  async 'd7-nunca-dos-veces'() {
    const { undo, app } = await setup();
    await app.press('una vez');
    await clock.advance(5000);
    void undo.releaseSend(A);
    await undo.releaseAllSends();
    await app.press('otra');
    void undo.releaseSend(A);
    void undo.releaseSend(A);
    await clock.advance(60_000);
    assert.deepEqual(texts(), ['una vez', 'otra']);
    assert.equal(new Set(sent().map((p) => p.client_id)).size, 2);
  },

  async 'borde-deshacer-al-vencer'() {
    const { undo, app } = await setup();
    await app.press('justo antes');
    await clock.advance(4999);
    assert.equal(undo.undoSend(A), true);
    await clock.advance(1);
    assert.deepEqual(texts(), []);
    await app.type('');
    await app.press('justo después');
    await clock.advance(5000);
    assert.equal(undo.undoSend(A), false);
    assert.equal(app.controller.getDraft(A), '');
    assert.deepEqual(texts(), ['justo después']);
  },

  async 'borde-reloj-atrasado'() {
    const { undo, app } = await setup();
    await app.press('dormido');
    clock.jump(60_000);
    assert.equal(undo.undoSend(A), true, 'mientras no se haya entregado, deshacer gana');
    await clock.advance(1);
    assert.deepEqual(texts(), []);
  },

  async 'd8-reintentar-y-reaccionar-sin-espera'() {
    selectConversation(null);
    const app = await mount();
    const failed = reply('11111111-1111-4111-8111-111111111111', A, { text: 'falló', status: 'failed' });
    app.controller.setMessages([failed]);
    app.controller.retryMessage(failed);
    await settle();
    assert.deepEqual(texts(), ['falló']);
    app.controller.react(app.controller.messages[0]!, '👍');
    await settle();
    assert.ok(out.some((call) => call.name === 'react'));
  },

  async 'd8-reintentar-libera-el-retenido'() {
    const { app } = await setup();
    await app.press('retenido');
    const failed = reply('11111111-1111-4111-8111-111111111111', A, { text: 'falló', status: 'failed' });
    app.controller.retryMessage(failed);
    await settle();
    assert.deepEqual(texts(), ['retenido', 'falló']);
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
