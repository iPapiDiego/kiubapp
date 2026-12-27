import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  beginComposerRig,
  endComposerRig,
  mountRig,
  runtime,
  setupComposerRig,
  textareaFocused,
  type Rig,
} from '../fixtures/composer-rig';
import { keyboardEvent } from '../fixtures/composer-harness';
import { selectConversation } from '../../src/scripts/conversation-bus';
import { clearQuickRepliesCache, type QuickReplyRepository } from '../../src/scripts/quick-replies-store';
import type { QuickReply, QuickReplySaveParams } from '../../src/types/quick-replies';

const items: QuickReply[] = [
  { id: 'a', shortcut: 'precio', text: 'Precio: 10 {nombre}' },
  { id: 'b', shortcut: 'catalogo', text: 'Te paso el catálogo' },
];

function fakeRepo(list: QuickReply[] = items): QuickReplyRepository {
  return {
    async list() { return list.map((item) => ({ ...item })); },
    async save(params: QuickReplySaveParams) {
      return { id: params.id ?? 'nuevo', shortcut: params.shortcut, text: params.text };
    },
    async remove() {},
    async order() {},
  };
}

function fill(rig: Rig, value: string, caret = value.length): void {
  rig.api.text = value;
  rig.textarea.value = value;
  rig.textarea.selectionStart = caret;
  rig.textarea.selectionEnd = caret;
}

beforeAll(setupComposerRig);
afterEach(endComposerRig);

describe('Composer.svelte con frases rápidas', () => {
  test('la barra abre la lista, Intro inserta sin enviar y respeta el borrador', async () => {
    beginComposerRig();
    clearQuickRepliesCache();
    selectConversation({ jid: '120363000000000001@g.us', name: 'Vecinos', kind: 'group' });
    const sends: string[] = [];
    const changes: string[] = [];
    const rig = mountRig({
      quickReplies: fakeRepo(),
      onsend: (value) => sends.push(value),
      onchange: (value) => changes.push(value),
    });
    await rig.settle();
    fill(rig, '/pre');
    rig.api.handleInput();
    runtime.flushSync();
    expect(rig.api.quickOpen).toBe(true);
    expect((rig.api.quickItems as QuickReply[]).map((item) => item.id)).toEqual(['a']);
    const enter = keyboardEvent('Enter');
    rig.api.handleKey(enter.event);
    expect(enter.prevented()).toBe(true);
    expect(sends).toEqual([]);
    expect(rig.api.text).toBe('Precio: 10 Vecinos');
    expect(changes).toEqual(['/pre', 'Precio: 10 Vecinos']);
    expect(rig.api.quickOpen).toBe(false);
    await rig.settle();
    expect(textareaFocused(rig.textarea)).toBe(1);
    expect(rig.textarea.selectionCalls.at(-1)).toEqual([18, 18]);
    rig.stop();
  });

  test('conserva el resto del texto, las menciones y el borrador al insertar en medio', async () => {
    beginComposerRig();
    clearQuickRepliesCache();
    selectConversation({ jid: '34611000001@s.whatsapp.net', name: '+34 611 00 00 01', kind: 'direct' });
    const sends: string[] = [];
    const changes: string[] = [];
    const rig = mountRig({
      quickReplies: fakeRepo([{ id: 'z', shortcut: 'saludo', text: 'Hola {nombre}, ¿qué tal?' }]),
      onsend: (value) => sends.push(value),
      onchange: (value) => changes.push(value),
    });
    await rig.settle();
    fill(rig, 'Antes /saludo después', 13);
    rig.api.handleInput();
    runtime.flushSync();
    expect(rig.api.quickOpen).toBe(true);
    const tab = keyboardEvent('Tab');
    rig.api.handleKey(tab.event);
    expect(tab.prevented()).toBe(true);
    expect(sends).toEqual([]);
    expect(rig.api.text).toBe('Antes Hola, ¿qué tal? después');
    expect(changes).toEqual(['Antes /saludo después', 'Antes Hola, ¿qué tal? después']);
    expect(rig.harness.mentionCalls).toContainEqual(['input', rig.textarea]);
    await rig.settle();
    rig.stop();
  });

  test('en edición no abre la lista ni inserta; sin coincidencias no hay lista', async () => {
    beginComposerRig();
    clearQuickRepliesCache();
    selectConversation({ jid: '120363000000000001@g.us', name: 'Vecinos', kind: 'group' });
    const sends: string[] = [];
    const rig = mountRig({
      quickReplies: fakeRepo(),
      editing: {
        id: 'm1', chat_jid: '120363000000000001@g.us', sender_jid: 'me', sender_name: 'Tú',
        from_me: true, timestamp: 1, kind: 'text', text: 'original', caption: null,
        media: null, quoted: null, reactions: [], status: null, edited: false, starred: false,
      } as never,
      onsend: (value) => sends.push(value),
    });
    await rig.settle();
    fill(rig, '/precio');
    rig.api.handleInput();
    runtime.flushSync();
    expect(rig.api.quickOpen).toBe(false);
    rig.update({ editing: null });
    await rig.settle();
    fill(rig, '/zzz');
    rig.api.handleInput();
    runtime.flushSync();
    expect(rig.api.quickOpen).toBe(false);
    expect(sends).toEqual([]);
    rig.stop();
  });

  test('solo una lista abierta entre menciones y frases rápidas', async () => {
    const { loadComposerModules } = await import('../fixtures/composer-harness');
    const modules = await loadComposerModules();
    const changes: string[] = [];
    let mentionOpen = false;
    let quickOpen = false;
    let mentionClosed = 0;
    let quickClosed = 0;
    const mention = {
      get open() { return mentionOpen; },
      input() {},
      handleKey() { return false; },
      close() { mentionOpen = false; mentionClosed += 1; },
    };
    const quick = {
      get open() { return quickOpen; },
      input() {},
      handleKey() { return false; },
      close() { quickOpen = false; quickClosed += 1; },
    };
    const input = modules.input.createComposerInput({
      getText: () => '/',
      setText() {},
      getArea: () => null,
      editing: () => false,
      onchange: (value: string) => changes.push(value),
      mention: mention as never,
      quick: quick as never,
      typing: { update() {} },
      closeEmoji() {},
      autosize() {},
      submit() {},
    });
    quickOpen = true;
    mentionOpen = true;
    input.handleInput();
    expect(quickOpen).toBe(true);
    expect(mentionOpen).toBe(false);
    expect(mentionClosed).toBe(1);

    quickOpen = false;
    mentionOpen = true;
    input.handleInput();
    expect(mentionOpen).toBe(true);
    expect(quickOpen).toBe(false);
    expect(quickClosed).toBeGreaterThan(0);
  });
});
