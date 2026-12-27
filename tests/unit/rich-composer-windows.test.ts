import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from 'svelte/compiler';
import {
  attachment,
  beginComposerRig,
  endComposerRig,
  message,
  mountRig,
  runtime,
  setupComposerRig,
  textareaFocused,
  voiceOf,
  type Rig,
} from '../fixtures/composer-rig';
import { keyboardEvent } from '../fixtures/composer-harness';
import { compileComponent, settle } from '../fixtures/svelte-script-harness';
import { createRetryClientIds } from '../../src/scripts/rich-window';
import { clearQuickRepliesCache, type QuickReplyRepository } from '../../src/scripts/quick-replies-store';
import { holdSend, pendingUndo } from '../../src/scripts/undo-send';
import { RichOutbox } from '../../src/scripts/rich-outbox';
import { sortMessages, upsertMessage } from '../../src/scripts/conversation-logic';
import type { Message } from '../../src/types/wa';
import type { Sticker } from '../../src/types/rich';
import type { QuickReply, QuickReplySaveParams } from '../../src/types/quick-replies';

const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const ROOT = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

function fakeQuickRepo(): QuickReplyRepository {
  const items: QuickReply[] = [{ id: 'a', shortcut: 'precio', text: 'Precio: 10' }];
  return {
    async list() { return items.map((item) => ({ ...item })); },
    async save(params: QuickReplySaveParams) {
      return { id: params.id ?? 'nuevo', shortcut: params.shortcut, text: params.text };
    },
    async remove() {},
    async order() {},
  };
}

function fill(rig: Rig, value: string): void {
  rig.api.text = value;
  rig.textarea.value = value;
  rig.textarea.selectionStart = value.length;
  rig.textarea.selectionEnd = value.length;
}

beforeAll(setupComposerRig);
beforeEach(() => {
  beginComposerRig();
  clearQuickRepliesCache();
});
afterEach(() => {
  clearQuickRepliesCache();
  endComposerRig();
});

describe('Composer real: acceso desde el chat', () => {
  test('editar un mensaje no bloquea el emoji; sí las ventanas nuevas y los adjuntos', async () => {
    const changes: string[] = [];
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      editing: message({
        id: 'e1', chat_jid: 'chatA@s.whatsapp.net', from_me: true,
        text: 'original', kind: 'text',
      }),
      onchange: (value) => changes.push(value),
    });
    const { api, textarea, update, settle: flush } = rig;
    await flush();
    expect(api.text).toBe('original');
    textarea.selectionStart = textarea.selectionEnd = api.text.length;

    api.toggleEmoji();
    runtime.flushSync();
    expect(api.emojiOpen).toBe(true);
    api.insertTextAtCaret('😀');
    runtime.flushSync();
    await flush();
    expect(api.text).toBe('original😀');
    expect(api.emojiOpen).toBe(false);
    expect(changes).toEqual([]);

    api.toggleEmoji();
    runtime.flushSync();
    expect(api.emojiOpen).toBe(true);
    api.toggleMedia();
    runtime.flushSync();
    expect(api.mediaOpen).toBe(false);
    expect(api.emojiOpen).toBe(true);
    api.closeRichLayer();
    void api.pickMenu('poll');
    api.toggleSticker();
    runtime.flushSync();
    expect(api.richOpen).toBeNull();

    update({ editing: null });
    await flush();
  });

  test('con cita y con adjuntos los botones existentes conservan su comportamiento', async () => {
    const r1 = message({ id: 'r1', text: 'citado' });
    const changes: string[] = [];
    const sends: string[] = [];
    const files = [attachment()];
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      reply: r1,
      droppedFiles: files,
      initialDraft: 'hola',
      onchange: (value) => changes.push(value),
      onsend: (value) => sends.push(value),
    });
    const { api, harness, update } = rig;
    harness.mentionOutgoing = (text) => ({ text, mentions: [] });

    api.toggleEmoji();
    runtime.flushSync();
    expect(api.emojiOpen).toBe(true);
    expect(rig.props.reply).toEqual(r1);
    expect(rig.props.droppedFiles).toBe(files);
    expect(api.showSend).toBe(true);

    const esc = keyboardEvent('Escape');
    api.handleEscapeKey(esc.event);
    expect(esc.prevented()).toBe(true);
    expect(api.emojiOpen).toBe(false);
    expect(rig.props.reply).toEqual(r1);

    api.toggleMedia();
    runtime.flushSync();
    expect(api.mediaOpen).toBe(true);
    expect(rig.props.reply).toEqual(r1);
    api.closeMediaMenu();

    update({ droppedFiles: [] });
    await rig.settle();
    api.submit();
    expect(sends).toEqual(['hola']);
    expect(api.text).toBe('');
    expect(changes).toEqual(['']);

    const source = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(source).toContain('disabled={!!editing}');
    expect(source).toContain('disabled={menus.mediaBusy || !!editing}');
    expect(source).toContain('disabled={menus.mediaBusy || editingState.saving}');
  });

  test('menú + abre Encuesta/Ubicación/Contacto y el botón junto al emoji abre Stickers', () => {
    const rig = mountRig({ chatJid: 'chatA@s.whatsapp.net' });
    const { api } = rig;
    expect(api.richOpen).toBeNull();

    void api.pickMenu('poll');
    runtime.flushSync();
    expect(api.richOpen).toBe('poll');
    expect(api.richChatJid).toBe('chatA@s.whatsapp.net');

    api.toggleSticker();
    runtime.flushSync();
    expect(api.richOpen).toBe('sticker');
    api.toggleSticker();
    runtime.flushSync();
    expect(api.richOpen).toBeNull();

    void api.pickMenu('location');
    runtime.flushSync();
    expect(api.richOpen).toBe('location');
    api.closeRichLayer();
    void api.pickMenu('contact');
    runtime.flushSync();
    expect(api.richOpen).toBe('contact');
  });

  test('una sola capa: abrir una cierra emoji, menú, menciones y frases', async () => {
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      quickReplies: fakeQuickRepo(),
    });
    const { api, harness } = rig;
    await rig.settle();

    api.toggleEmoji();
    runtime.flushSync();
    expect(api.emojiOpen).toBe(true);
    expect(harness.mentionCalls.some(([name]) => name === 'close')).toBe(true);

    api.toggleMedia();
    runtime.flushSync();
    expect(api.mediaOpen).toBe(true);
    expect(api.emojiOpen).toBe(false);

    void api.pickMenu('poll');
    runtime.flushSync();
    expect(api.richOpen).toBe('poll');
    expect(api.mediaOpen).toBe(false);

    api.toggleEmoji();
    runtime.flushSync();
    expect(api.emojiOpen).toBe(true);
    expect(api.richOpen).toBeNull();

    // Abrir la lista de frases rápidas al escribir cierra el emoji.
    fill(rig, '/pre');
    api.handleInput();
    runtime.flushSync();
    await rig.settle();
    expect(api.quickOpen).toBe(true);
    expect(api.emojiOpen).toBe(false);

    api.toggleMedia();
    runtime.flushSync();
    expect(api.mediaOpen).toBe(true);
    expect(api.quickOpen).toBe(false);

    // Y abrir una ventana nueva cierra la lista de frases rápidas.
    fill(rig, '/pre');
    await rig.settle();
    api.handleInput();
    runtime.flushSync();
    await rig.settle();
    expect(api.quickOpen).toBe(true);
    void api.pickMenu('contact');
    runtime.flushSync();
    expect(api.richOpen).toBe('contact');
    expect(api.quickOpen).toBe(false);
  });

  test('al abrir fija chat y cita; al enviar quita la cita solo si sigue igual y no toca texto ni adjuntos', async () => {
    const r1 = message({ id: 'r1', text: 'citado' });
    const r2 = message({ id: 'r2', text: 'otro' });
    const changes: string[] = [];
    const files = [attachment()];
    let cancelReply = 0;
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      reply: r1,
      initialDraft: 'borrador escrito',
      droppedFiles: files,
      onchange: (value) => changes.push(value),
      oncancelreply: () => { cancelReply += 1; rig.update({ reply: null }); },
    });
    const { api, update, settle } = rig;

    void api.pickMenu('poll');
    runtime.flushSync();
    expect(api.richChatJid).toBe('chatA@s.whatsapp.net');
    expect(api.richReplyId).toBe('r1');

    // Cambiar la cita mientras la ventana está abierta no cambia la del envío.
    update({ reply: r2 });
    await settle();
    expect(api.richOpen).toBe('poll');
    expect(api.richReplyId).toBe('r1');
    api.handleRichSent();
    expect(cancelReply).toBe(0);
    expect(api.text).toBe('borrador escrito');
    expect(rig.props.droppedFiles).toBe(files);
    expect(changes).toEqual([]);

    // Cancelar o fallar deja la cita como estaba.
    api.closeRichLayer();
    await settle();
    expect(cancelReply).toBe(0);
    expect(rig.props.reply).toEqual(r2);
    expect(changes).toEqual([]);

    // Si la cita sigue siendo la misma, el éxito la quita.
    update({ reply: r1 });
    await settle();
    api.toggleSticker();
    runtime.flushSync();
    expect(api.richReplyId).toBe('r1');
    api.handleRichSent();
    expect(cancelReply).toBe(1);
    expect(api.text).toBe('borrador escrito');
    expect(rig.props.droppedFiles).toBe(files);
    expect(changes).toEqual([]);

    // Si no se abrió con cita, un éxito no quita una cita elegida después.
    api.closeRichLayer();
    update({ reply: null });
    await settle();
    void api.pickMenu('location');
    runtime.flushSync();
    expect(api.richReplyId).toBeNull();
    update({ reply: r2 });
    await settle();
    api.handleRichSent();
    expect(cancelReply).toBe(1);

    // Cerrar mientras envía y abrir otra ventana con otra cita no borra la nueva:
    // la respuesta tardía lleva la cita congelada de su apertura (r1, no r2).
    update({ reply: r1 });
    await settle();
    void api.pickMenu('poll');
    runtime.flushSync();
    api.closeRichLayer();
    update({ reply: r2 });
    await settle();
    api.toggleSticker();
    runtime.flushSync();
    api.handleRichSent(undefined, 'r1');
    expect(cancelReply).toBe(1);
    expect(rig.props.reply).toEqual(r2);
    api.handleRichSent(undefined, 'r2');
    expect(cancelReply).toBe(2);
  });

  test('editando, grabando voz o sin chat no se abren las ventanas nuevas', async () => {
    const voiceFlag = runtime.box(false);
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      voice: voiceOf(voiceFlag),
    });
    const { api, update, settle } = rig;

    update({ editing: message({ id: 'e1', text: 'editando', from_me: true }) });
    await settle();
    void api.pickMenu('poll');
    api.toggleSticker();
    runtime.flushSync();
    expect(api.richOpen).toBeNull();

    update({ editing: null });
    await settle();
    void api.pickMenu('poll');
    runtime.flushSync();
    expect(api.richOpen).toBe('poll');
    voiceFlag.value = true;
    runtime.flushSync();
    await settle();
    expect(api.richOpen).toBeNull();
    api.toggleSticker();
    runtime.flushSync();
    expect(api.richOpen).toBeNull();
    voiceFlag.value = false;
    runtime.flushSync();
    await settle();
    api.toggleSticker();
    runtime.flushSync();
    expect(api.richOpen).toBe('sticker');

    const empty = mountRig({ chatJid: '' });
    void empty.api.pickMenu('contact');
    empty.api.toggleSticker();
    runtime.flushSync();
    expect(empty.api.richOpen).toBeNull();
  });
});
