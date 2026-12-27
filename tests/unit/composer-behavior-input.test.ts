import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { keyboardEvent } from '../fixtures/composer-harness';
import {
  attachment,
  beginComposerRig,
  endComposerRig,
  message,
  mountRig,
  runtime,
  setupComposerRig,
  textareaFocused,
  updateQueries,
  voiceOf,
} from '../fixtures/composer-rig';

beforeAll(setupComposerRig);
beforeEach(() => { beginComposerRig(); });
afterEach(endComposerRig);

describe('comportamiento real de Composer.svelte: entrada, menús y pegado', () => {
  test('showSend depende de texto no vacío o de adjuntos', () => {
    const rig = mountRig();
    expect(rig.api.text).toBe('');
    expect(rig.api.showSend).toBe(false);

    rig.api.text = 'hola';
    runtime.flushSync();
    expect(rig.api.showSend).toBe(true);

    rig.api.text = '   ';
    runtime.flushSync();
    expect(rig.api.showSend).toBe(false);

    rig.update({ droppedFiles: [attachment()] });
    runtime.flushSync();
    expect(rig.api.showSend).toBe(true);
  });

  test('Enter envía salvo con Shift, composición IME o tecla consumida por menciones', () => {
    const sends: string[] = [];
    const rig = mountRig({ initialDraft: 'hola', onsend: (value) => sends.push(value) });
    const { api, harness } = rig;
    harness.mentionOutgoing = (text) => ({ text: `${text} @Ana`, mentions: ['34600@s.whatsapp.net'] });

    for (const event of [
      keyboardEvent('Enter', { shiftKey: true }),
      keyboardEvent('Enter', { isComposing: true }),
      keyboardEvent('Enter', { keyCode: 229 }),
    ]) {
      api.handleKey(event.event);
      expect(event.prevented()).toBe(false);
      expect(sends).toEqual([]);
    }

    harness.mentionKey = () => true;
    const mentionKey = keyboardEvent('Enter');
    api.handleKey(mentionKey.event);
    expect(mentionKey.prevented()).toBe(false);
    expect(sends).toEqual([]);
    harness.mentionKey = null;

    const normal = keyboardEvent('Enter');
    api.handleKey(normal.event);
    expect(normal.prevented()).toBe(true);
    expect(sends).toEqual(['hola @Ana']);
    expect(api.text).toBe('');
  });

  test('menú de adjuntos: closeMediaMenu devuelve el foco solo si sigue cerrado', async () => {
    const rig = mountRig();
    const { api, attachButton, settle } = rig;
    api.mediaOpen = true;
    api.closeMediaMenu(false);
    expect(api.mediaOpen).toBe(false);
    await settle();
    expect(attachButton.focusCalls).toEqual([]);

    api.mediaOpen = true;
    api.closeMediaMenu(true);
    expect(api.mediaOpen).toBe(false);
    await settle();
    expect(attachButton.focusCalls).toEqual([{ preventScroll: true }]);

    api.mediaOpen = true;
    api.closeMediaMenu(true);
    api.mediaOpen = true;
    await settle();
    expect(attachButton.focusCalls).toHaveLength(1);
  });

  test('pickKind cierra el menú, evita solapes y enfoca al terminar; quitar adjunto enfoca si queda vacía', async () => {
    let resolvePick: ((value: boolean) => void) | null = null;
    const picked: string[] = [];
    const removed: unknown[] = [];
    const rig = mountRig({
      droppedFiles: [attachment(0), attachment(1)],
      onsendmedia: (kind) => {
        picked.push(kind);
        return new Promise<boolean>((resolve) => { resolvePick = resolve; });
      },
      onremoveattachment: (file) => removed.push(file),
    });
    const { api, textarea, settle, update } = rig;
    api.mediaOpen = true;
    const first = api.pickKind('image');
    expect(picked).toEqual(['image']);
    expect(api.mediaOpen).toBe(false);
    await api.pickKind('video');
    expect(picked).toEqual(['image']);
    expect(textareaFocused(textarea)).toBe(0);
    resolvePick!(true);
    await first;
    expect(textareaFocused(textarea)).toBe(1);
    expect(textarea.focusCalls[0]).toBeUndefined();

    const firstFile = attachment(0);
    const secondFile = attachment(1);
    api.removeAttachment(firstFile);
    expect(removed).toEqual([firstFile]);
    expect(textareaFocused(textarea)).toBe(1);
    update({ droppedFiles: [] });
    api.removeAttachment(secondFile);
    expect(removed).toEqual([firstFile, secondFile]);
    expect(textareaFocused(textarea)).toBe(2);
    await settle();
  });

  test('la mención escribe con foco y cursor al final; en edición no anuncia el borrador', async () => {
    const changes: string[] = [];
    const rig = mountRig({ onchange: (value) => changes.push(value) });
    const { api, textarea, harness, update, settle } = rig;
    const options = harness.mentionOptions!;
    expect(options.editing()).toBe(false);
    options.setText('hola @Ana ', 11);
    expect(api.text).toBe('hola @Ana ');
    expect(changes).toEqual(['hola @Ana ']);
    await settle();
    expect(textareaFocused(textarea)).toBe(1);
    expect(textarea.selectionCalls).toEqual([[11, 11]]);
    expect(textarea.scrollTop).toBe(textarea.scrollHeight);
    expect(textarea.style.height).toBe('40px');

    update({ editing: message({ id: 'e', text: 'editando' }) });
    await settle();
    expect(options.editing()).toBe(true);
    const beforeChanges = changes.length;
    const beforeFocus = textareaFocused(textarea);
    options.setText('otro', 4);
    expect(api.text).toBe('otro');
    expect(changes).toHaveLength(beforeChanges);
    await settle();
    expect(textareaFocused(textarea)).toBe(beforeFocus + 1);
    expect(textarea.selectionCalls.at(-1)).toEqual([4, 4]);
    expect(textarea.scrollTop).toBe(textarea.scrollHeight);
  });

  test('handleInput redimensiona y avisa menciones; fuera de edición guarda borrador y typing', () => {
    const changes: string[] = [];
    const rig = mountRig({ onchange: (value) => changes.push(value) });
    const { api, textarea, harness } = rig;
    api.text = 'hola';
    runtime.flushSync();
    api.handleInput();
    expect(textarea.style.height).toBe('40px');
    expect(harness.mentionCalls).toContainEqual(['input', textarea]);
    expect(changes).toEqual(['hola']);
    expect(updateQueries(harness)).toEqual([['update', 'hola']]);
  });

  test('handlePaste delega en el script nativo y conecta error e inserción en el cursor', async () => {
    const changes: string[] = [];
    const rig = mountRig({
      initialDraft: 'hola',
      onchange: (value) => changes.push(value),
    }, undefined);
    const { api, textarea, harness, update, settle } = rig;
    textarea.selectionStart = 4;
    textarea.selectionEnd = 4;
    const event = { type: 'paste' } as unknown as ClipboardEvent;
    harness.pasteBehavior = (_clipboardEvent, options) => {
      options.setError('No se pudo pegar la imagen');
      options.insertText('!');
    };
    api.handlePaste(event);
    expect(harness.pasteCalls).toHaveLength(1);
    expect(harness.pasteCalls[0]!.event).toBe(event);
    expect(harness.pasteCalls[0]!.editing).toBe(false);
    expect(harness.pasteCalls[0]!.voiceActive).toBe(false);
    expect(api.pasteError).toBe('No se pudo pegar la imagen');
    expect(api.text).toBe('hola!');
    expect(changes).toEqual(['hola!']);
    await settle();
    expect(textareaFocused(textarea)).toBe(1);
    expect(textarea.selectionCalls).toEqual([[5, 5]]);

    const voiceActive = runtime.box(true);
    harness.pasteBehavior = null;
    update({ editing: message({ id: 'e', text: 'hola' }), voice: voiceOf(voiceActive) });
    await settle();
    const second = { type: 'paste' } as unknown as ClipboardEvent;
    api.handlePaste(second);
    expect(harness.pasteCalls[1]!.editing).toBe(true);
    expect(harness.pasteCalls[1]!.voiceActive).toBe(true);
  });

  test('el aviso de typing usa la prop ontyping vigente', () => {
    const first: boolean[] = [];
    const second: boolean[] = [];
    const rig = mountRig({ ontyping: (value) => first.push(value) });
    rig.harness.typingNotify!(true);
    expect(first).toEqual([true]);
    rig.update({ ontyping: (value) => second.push(value) });
    rig.harness.typingNotify!(false);
    expect(first).toEqual([true]);
    expect(second).toEqual([false]);
  });
});
