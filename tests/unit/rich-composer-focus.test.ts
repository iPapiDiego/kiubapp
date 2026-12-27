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
  test('solo lectura: ConversationPane no monta el Composer y solo pasa chatJid', () => {
    const pane = read('src/components/whatsapp/conversation/ConversationPane.svelte');
    expect(pane).toContain('chatJid={chat.jid}');
    const readonlyStart = pane.indexOf('{:else if readOnly}');
    const composerElse = pane.indexOf('{:else}', readonlyStart);
    expect(readonlyStart).toBeGreaterThan(-1);
    expect(pane.slice(readonlyStart, composerElse)).not.toContain('<Composer');
    expect(pane.slice(composerElse)).toContain('<Composer');
    for (const file of [
      'src/components/whatsapp/conversation/Composer.svelte',
      'src/components/whatsapp/conversation/ComposerMenu.svelte',
      'src/components/whatsapp/conversation/ComposerLayers.svelte',
      'src/scripts/composer-menus.svelte.ts',
    ]) {
      expect(read(file), file).not.toContain('currentConversation');
    }
  });

  test('Esc cierra solo la ventana de arriba y devuelve el foco a su botón o al cuadro', async () => {
    const r1 = message({ id: 'r1', text: 'citado' });
    const stickerButton = { focusCalls: [] as unknown[], focus(options?: unknown) { stickerButton.focusCalls.push(options); } };
    let cancelReply = 0;
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      reply: r1,
      oncancelreply: () => { cancelReply += 1; rig.update({ reply: null }); },
    }, undefined, { stickerButton });
    const { api, attachButton, textarea, settle } = rig;

    void api.pickMenu('poll');
    runtime.flushSync();
    const first = keyboardEvent('Escape');
    api.handleEscapeKey(first.event);
    expect(first.prevented()).toBe(true);
    expect(api.richOpen).toBeNull();
    expect(cancelReply).toBe(0);
    expect(rig.props.reply).toEqual(r1);
    await settle();
    expect(attachButton.focusCalls).toEqual([{ preventScroll: true }]);

    api.toggleSticker();
    runtime.flushSync();
    const second = keyboardEvent('Escape');
    api.handleEscapeKey(second.event);
    expect(api.richOpen).toBeNull();
    await settle();
    expect(stickerButton.focusCalls).toEqual([{ preventScroll: true }]);

    api.toggleSticker();
    runtime.flushSync();
    const before = textareaFocused(textarea);
    api.closeRichLayer(true);
    await settle();
    expect(textareaFocused(textarea)).toBe(before);

    // El siguiente Esc cierra la cita (la capa de abajo), no antes.
    const third = keyboardEvent('Escape');
    api.handleEscapeKey(third.event);
    expect(cancelReply).toBe(1);
    expect(rig.props.reply).toBeNull();
  });

  test('foco: al enviar encuesta/ubicación/contacto va al cuadro; al cancelar al botón; stickers al suyo', async () => {
    const r1 = message({ id: 'r1', text: 'citado' });
    const stickerButton = { focusCalls: [] as unknown[], focus(options?: unknown) { stickerButton.focusCalls.push(options); } };
    let cancelReply = 0;
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      reply: r1,
      oncancelreply: () => { cancelReply += 1; rig.update({ reply: null }); },
    }, undefined, { stickerButton });
    const { api, attachButton, textarea, update, settle: flush } = rig;

    for (const kind of ['poll', 'location', 'contact'] as const) {
      update({ reply: r1 });
      await flush();
      const beforeText = textareaFocused(textarea);
      const beforeAttach = attachButton.focusCalls.length;
      void api.pickMenu(kind);
      runtime.flushSync();
      expect(api.richOpen).toBe(kind);
      api.handleRichSent(undefined, 'r1', api.richToken);
      api.closeRichLayer(true);
      await flush();
      expect(textareaFocused(textarea), kind).toBe(beforeText + 1);
      expect(attachButton.focusCalls.length, kind).toBe(beforeAttach);
    }
    expect(cancelReply).toBe(3);

    // Cancelar sigue devolviendo el foco al botón que la abrió.
    const beforeCancelText = textareaFocused(textarea);
    const beforeCancelAttach = attachButton.focusCalls.length;
    void api.pickMenu('poll');
    runtime.flushSync();
    api.closeRichLayer(true);
    await flush();
    expect(attachButton.focusCalls.length).toBe(beforeCancelAttach + 1);
    expect(textareaFocused(textarea)).toBe(beforeCancelText);

    // Un sticker enviado con éxito no roba el foco al cerrar el panel: va a su botón.
    api.toggleSticker();
    runtime.flushSync();
    api.handleRichSent(undefined, null, api.richToken);
    const beforeStickerText = textareaFocused(textarea);
    const beforeStickerButton = stickerButton.focusCalls.length;
    api.closeRichLayer(true);
    await flush();
    expect(stickerButton.focusCalls.length).toBe(beforeStickerButton + 1);
    expect(textareaFocused(textarea)).toBe(beforeStickerText);
  });

  test('bloquear, cambiar de cuenta o de chat cierra todas las capas', async () => {
    const rig = mountRig({ chatJid: 'chatA@s.whatsapp.net' });
    const { api, update, window: win, settle } = rig;

    api.toggleEmoji();
    runtime.flushSync();
    win.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));
    expect(api.emojiOpen).toBe(true);
    win.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    runtime.flushSync();
    expect(api.emojiOpen).toBe(false);
    expect(api.mediaOpen).toBe(false);
    expect(api.richOpen).toBeNull();

    api.toggleMedia();
    runtime.flushSync();
    expect(api.mediaOpen).toBe(true);
    win.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'logged_out' } }));
    runtime.flushSync();
    expect(api.mediaOpen).toBe(false);

    void api.pickMenu('poll');
    runtime.flushSync();
    expect(api.richOpen).toBe('poll');
    update({ chatJid: 'chatB@s.whatsapp.net' });
    await settle();
    expect(api.richOpen).toBeNull();
    expect(api.emojiOpen).toBe(false);
    expect(api.mediaOpen).toBe(false);
  });

  test('el mensaje enviado no se duplica: respuesta y message_upsert a la vez, tras el texto retenido', async () => {
    const r1 = message({ id: 'r1', text: 'citado' });
    let cancelReply = 0;
    const rig = mountRig({
      chatJid: 'chatA@s.whatsapp.net',
      reply: r1,
      oncancelreply: () => { cancelReply += 1; },
    });
    void rig.api.pickMenu('poll');
    runtime.flushSync();

    const list: Message[] = [];
    const order: string[] = [];
    const heldText = message({
      id: 'texto-1', chat_jid: 'chatA@s.whatsapp.net', from_me: true, text: 'hola',
      kind: 'text', timestamp: 100, status: 'pending',
    });
    holdSend('chatA@s.whatsapp.net', 30, () => {
      order.push('texto');
      list.push(heldText);
    }, () => {});
    expect(pendingUndo('chatA@s.whatsapp.net')).not.toBeNull();

    const confirmed = message({
      id: 'rich-1', chat_jid: 'chatA@s.whatsapp.net', from_me: true, kind: 'poll',
      text: null, timestamp: 200, status: 'sent',
      poll: { question: '¿Sí?', options: [{ name: 'Sí', votes: 0, mine: false }, { name: 'No', votes: 0, mine: false }], multiple: false, voters: 0 },
    });
    const outbox = new RichOutbox();
    const run = outbox.run('chatA@s.whatsapp.net', 'client-1', async () => {
      order.push('rico');
      // La respuesta (onsent) y el evento message_upsert llegan en el mismo turno.
      rig.api.handleRichSent();
      list.splice(0, list.length, ...upsertMessage(list, confirmed));
      list.splice(0, list.length, ...upsertMessage(list, confirmed));
      return { message: confirmed };
    });
    const result = await run;
    expect(result?.message.id).toBe('rich-1');
    expect(order).toEqual(['texto', 'rico']);
    expect(pendingUndo('chatA@s.whatsapp.net')).toBeNull();
    expect(list.filter((item) => item.id === 'rich-1')).toHaveLength(1);
    expect(sortMessages(list).map((item) => item.id)).toEqual(['texto-1', 'rich-1']);
    expect(cancelReply).toBe(1);
  });

  test('ancho mínimo: botón junto al emoji y reglas max-[860px] se conservan', () => {
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer.split('\n').length).toBeLessThanOrEqual(500);
    expect(composer).toContain('max-[860px]:gap-gutter-xs max-[860px]:px-gutter-sm');
    expect(composer).toContain('aria-label="Stickers"');
    expect(composer).toContain('name="sticker"');
    expect(composer).toContain('bind:this={stickerButton}');
    expect(composer).toContain('class={EMOJI_BUTTON}');
    expect(composer).toContain('min-w-0 flex-1');
    expect(composer).toContain('{#if menus.richOpen}');
    expect(composer).toContain('<ComposerLayers');
    const layers = read('src/components/whatsapp/conversation/ComposerLayers.svelte');
    expect(layers.split('\n').length).toBeLessThanOrEqual(500);
    expect(compile(layers, { filename: 'ComposerLayers.svelte', generate: 'client' }).js.code.length)
      .toBeGreaterThan(0);
    expect(compile(composer, { filename: 'Composer.svelte', generate: 'client' }).js.code.length)
      .toBeGreaterThan(0);
  });
});
