import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  attachment,
  beginComposerRig,
  endComposerRig,
  message,
  mountRig,
  runtime,
  setupComposerRig,
  stopQueries,
  textareaFocused,
  updateQueries,
  voiceOf,
  type Rig,
} from '../fixtures/composer-rig';

beforeAll(setupComposerRig);
beforeEach(() => { beginComposerRig(); });
afterEach(endComposerRig);

describe('comportamiento real de Composer.svelte', () => {
  test('edición: aparta el borrador, conserva menús cerrados, enfoca y lo devuelve al salir', async () => {
    const calls = { changes: [] as string[], cancel: 0 };
    const rig = mountRig({
      initialDraft: 'borrador',
      onchange: (value) => calls.changes.push(value),
      oncanceledit: () => { calls.cancel++; },
    });
    const { api, textarea, harness, update, settle } = rig;
    expect(api.text).toBe('borrador');
    expect(harness.mentionCalls).toContainEqual(['observe', 'borrador']);

    api.emojiOpen = true;
    api.mediaOpen = true;
    runtime.flushSync();
    update({ editing: message({ id: 'm1', from_me: true, text: 'original' }) });
    await settle();
    expect(api.text).toBe('original');
    expect(api.emojiOpen).toBe(false);
    expect(api.mediaOpen).toBe(false);
    expect(stopQueries(harness)).toBe(1);
    expect(textareaFocused(textarea)).toBe(1);
    expect(textarea.selectionCalls).toEqual([[8, 8]]);
    expect(calls.changes).toEqual([]);

    for (let i = 0; i < 5; i += 1) {
      runtime.flushSync();
      await settle();
    }
    expect(textareaFocused(textarea)).toBe(1);
    expect(stopQueries(harness)).toBe(1);

    // Mientras se edita, handleInput no anuncia borrador ni «escribiendo».
    api.text = 'cambio';
    runtime.flushSync();
    api.handleInput();
    expect(calls.changes).toEqual([]);
    expect(updateQueries(harness)).toEqual([]);
    expect(harness.mentionCalls).toContainEqual(['input', textarea]);
    expect(textarea.style.height).toBe('40px');

    // Cambiar de mensaje editado no pisa el borrador apartado.
    update({ editing: message({ id: 'm2', kind: 'image', caption: 'pie de foto' }) });
    await settle();
    expect(api.text).toBe('pie de foto');

    update({ editing: null });
    await settle();
    expect(api.text).toBe('borrador');
    expect(textarea.selectionCalls.at(-1)).toEqual([8, 8]);
    expect(calls.changes).toEqual([]);

    api.text = 'nuevo';
    runtime.flushSync();
    api.handleInput();
    expect(calls.changes).toEqual(['nuevo']);
    expect(updateQueries(harness)).toEqual([['update', 'nuevo']]);
  });

  test('Esc cierra una sola capa en orden: menús, edición, respuesta y bandeja', async () => {
    let rig!: Rig;
    const calls: string[] = [];
    const editing = message({ id: 'e1', text: 'editando', from_me: true });
    const reply = message({ id: 'r1', text: 'respondido' });
    const dropped = attachment();
    const setup = mountRig({
      initialDraft: 'borrador',
      editing,
      reply,
      droppedFiles: [dropped],
      oncanceledit: () => { calls.push('editar'); rig.update({ editing: null }); },
      oncancelreply: () => { calls.push('responder'); rig.update({ reply: null }); },
      ondismissdropped: () => { calls.push('bandeja'); rig.update({ droppedFiles: [] }); },
    });
    rig = setup;
    const { api, textarea, update, settle } = setup;
    await settle();
    api.emojiOpen = true;
    api.mediaOpen = true;
    runtime.flushSync();
    const baselineFocus = textareaFocused(textarea);

    const popup = keyboardEscape();
    api.handleEscapeKey(popup.event);
    expect(popup.prevented()).toBe(true);
    expect(api.emojiOpen).toBe(false);
    expect(api.mediaOpen).toBe(false);
    expect(calls).toEqual([]);
    expect(textareaFocused(textarea)).toBe(baselineFocus);

    const edit = keyboardEscape();
    api.handleEscapeKey(edit.event);
    expect(edit.prevented()).toBe(true);
    expect(calls).toEqual(['editar']);
    expect(textareaFocused(textarea)).toBeGreaterThan(baselineFocus);
    await settle();

    const replyEsc = keyboardEscape();
    api.handleEscapeKey(replyEsc.event);
    expect(replyEsc.prevented()).toBe(true);
    expect(calls).toEqual(['editar', 'responder']);
    await settle();

    const tray = keyboardEscape();
    api.handleEscapeKey(tray.event);
    expect(tray.prevented()).toBe(true);
    expect(calls).toEqual(['editar', 'responder', 'bandeja']);

    const focusAfterAll = textareaFocused(textarea);
    const nothing = keyboardEscape();
    api.handleEscapeKey(nothing.event);
    expect(nothing.prevented()).toBe(false);
    expect(calls).toEqual(['editar', 'responder', 'bandeja']);
    expect(textareaFocused(textarea)).toBe(focusAfterAll);

    // Un Esc ya atendido por una capa de dentro no cierra nada.
    update({ droppedFiles: [dropped] });
    api.emojiOpen = true;
    runtime.flushSync();
    const handled = keyboardEscape({ defaultPrevented: true });
    api.handleEscapeKey(handled.event);
    expect(handled.prevented()).toBe(false);
    expect(api.emojiOpen).toBe(true);
    expect(calls).toEqual(['editar', 'responder', 'bandeja']);
  });

  test('enviar texto limpia, cierra emojis y corta el alto; en blanco no hace nada', () => {
    const changes: string[] = [];
    const sends: string[] = [];
    const rig = mountRig({
      initialDraft: 'hola',
      onchange: (value) => changes.push(value),
      onsend: (value) => sends.push(value),
    });
    const { api, textarea, harness } = rig;
    harness.mentionOutgoing = (text) => ({ text, mentions: [] });
    api.emojiOpen = true;
    runtime.flushSync();
    api.submit();
    expect(sends).toEqual(['hola']);
    expect(changes).toEqual(['']);
    expect(api.text).toBe('');
    expect(api.emojiOpen).toBe(false);
    expect(textarea.style.height).toBe('auto');
    expect(stopQueries(harness)).toBe(1);

    api.text = '   ';
    runtime.flushSync();
    api.emojiOpen = true;
    runtime.flushSync();
    api.submit();
    expect(sends).toEqual(['hola']);
    expect(changes).toEqual(['']);
    expect(api.text).toBe('   ');
    expect(api.emojiOpen).toBe(true);
    expect(stopQueries(harness)).toBe(1);
  });

  test('enviar con adjuntos vacía la bandeja con el borrador restaurado antes de esperar', async () => {
    let resolveDrop: ((value: boolean) => void) | null = null;
    const kinds: string[] = [];
    const rig = mountRig({
      droppedFiles: [attachment()],
      getDraft: () => 'borrador guardado',
      onsenddropped: (kind) => {
        kinds.push(kind);
        return new Promise<boolean>((resolve) => { resolveDrop = resolve; });
      },
    });
    const { api, textarea, harness, settle } = rig;
    api.text = 'comentario';
    api.emojiOpen = true;
    api.mediaOpen = true;
    runtime.flushSync();
    api.submit();
    expect(kinds).toEqual(['document']);
    expect(api.text).toBe('borrador guardado');
    expect(api.emojiOpen).toBe(false);
    expect(api.mediaOpen).toBe(false);
    expect(stopQueries(harness)).toBe(1);
    expect(textarea.style.height).toBe('');
    await settle();
    expect(textarea.style.height).toBe('40px');
    resolveDrop!(true);
    await Promise.resolve();
  });

  test('sin onsenddropped, enviar con adjuntos no toca la bandeja', () => {
    const rig = mountRig({ droppedFiles: [attachment()], onsenddropped: undefined });
    rig.api.text = 'comentario';
    runtime.flushSync();
    rig.api.submit();
    expect(rig.api.text).toBe('comentario');
    expect(stopQueries(rig.harness)).toBe(0);
  });

  test('el envío usa las props onsend, onchange y onsenddropped vigentes', async () => {
    const first: string[] = [];
    const second: string[] = [];
    const changes: string[] = [];
    const dropped: string[] = [];
    const rig = mountRig({
      initialDraft: 'hola',
      onsend: (value) => first.push(value),
      getDraft: () => 'borrador nuevo',
    });
    rig.harness.mentionOutgoing = (text) => ({ text, mentions: [] });
    rig.update({
      onsend: (value) => second.push(value),
      onchange: (value) => changes.push(value),
      onsenddropped: async (kind) => { dropped.push(kind); return true; },
    });
    rig.api.submit();
    expect(first).toEqual([]);
    expect(second).toEqual(['hola']);
    expect(changes).toEqual(['']);
    expect(rig.api.text).toBe('');

    rig.api.text = 'con adjunto';
    rig.update({ droppedFiles: [attachment()] });
    rig.api.submit();
    await rig.settle();
    expect(dropped).toEqual(['document']);
    expect(rig.api.text).toBe('borrador nuevo');
  });

  test('wa-draft-restored rellena un cuadro vacío y el listener se limpia al destruir', async () => {
    let draft = 'recuperado';
    const changes: string[] = [];
    const rig = mountRig({
      getDraft: () => draft,
      onchange: (value) => changes.push(value),
    });
    const { api, textarea, window, update, settle } = rig;
    expect(window.listenerCount('wa-draft-restored')).toBe(1);

    window.dispatchEvent(new Event('wa-draft-restored'));
    await settle();
    expect(api.text).toBe('recuperado');
    expect(textarea.style.height).toBe('40px');
    expect(changes).toEqual([]);

    api.text = 'propio';
    runtime.flushSync();
    draft = 'otro';
    window.dispatchEvent(new Event('wa-draft-restored'));
    await settle();
    expect(api.text).toBe('propio');

    api.text = '';
    runtime.flushSync();
    update({ editing: message({ id: 'e', text: 'en edición' }) });
    await settle();
    window.dispatchEvent(new Event('wa-draft-restored'));
    await settle();
    expect(api.text).toBe('en edición');
    expect(window.addCount).toBe(1);

    rig.stop();
    expect(window.removeCount).toBe(1);
    expect(window.listenerCount('wa-draft-restored')).toBe(0);
    api.text = '';
    runtime.flushSync();
    window.dispatchEvent(new Event('wa-draft-restored'));
    await settle();
    expect(api.text).toBe('');
  });

  test('foco al responder y tras la voz; watchComposerFocus y la destrucción se limpian', async () => {
    const voiceActive = runtime.box(false);
    const rig = mountRig({
      initialDraft: 'borrador',
      voice: voiceOf(voiceActive),
    });
    const { api, textarea, harness, update, settle } = rig;
    expect(harness.focusWatches).toHaveLength(1);
    expect(harness.focusWatches[0]!.area()).toBe(textarea);
    expect(harness.focusWatches[0]!.voice()).toBe(false);

    update({ reply: message({ id: 'r1', text: 'cita' }) });
    await settle();
    expect(textareaFocused(textarea)).toBe(1);
    expect(textarea.selectionCalls).toEqual([[8, 8]]);
    expect(textarea.scrollTop).toBe(textarea.scrollHeight);
    expect(api.text).toBe('borrador');

    update({ reply: message({ id: 'r1', text: 'misma cita actualizada' }) });
    await settle();
    expect(textareaFocused(textarea)).toBe(1);

    voiceActive.value = true;
    runtime.flushSync();
    await settle();
    expect(harness.focusWatches[0]!.voice()).toBe(true);
    update({ reply: message({ id: 'r2', text: 'otra cita' }) });
    await settle();
    expect(textareaFocused(textarea)).toBe(1);

    api.emojiOpen = true;
    api.mediaOpen = true;
    runtime.flushSync();
    voiceActive.value = false;
    runtime.flushSync();
    await settle();
    expect(api.emojiOpen).toBe(false);
    expect(api.mediaOpen).toBe(false);
    expect(textareaFocused(textarea)).toBe(2);

    rig.stop();
    expect(harness.focusCleaned).toBe(1);
    expect(harness.typingCalls.at(-1)?.[0]).toBe('stop');
    expect(harness.mentionCalls.at(-1)?.[0]).toBe('destroy');
  });
});

function keyboardEscape(overrides: Record<string, unknown> = {}) {
  let prevented = false;
  const event = {
    key: 'Escape',
    defaultPrevented: false,
    ...overrides,
  } as unknown as KeyboardEvent & { defaultPrevented: boolean };
  event.preventDefault = () => { prevented = true; event.defaultPrevented = true; };
  return { event, prevented: () => prevented };
}
