import { describe, expect, test } from 'bun:test';
import { createPendingMessage } from '../../src/scripts/conversation-logic';
import { ConversationOutbox } from '../../src/scripts/conversation-outbox';
import { canForward, destinations, forwardedLabel, MAX_TARGETS, toggleTarget } from '../../src/scripts/forward-logic';
import { extendedMenuGroups } from '../../src/scripts/message-menu-extra';
import { setPrivateReply, takePrivateReply } from '../../src/scripts/private-reply';
import { MAX_SELECTED, selectedInOrder, selectionText, toggleSelection } from '../../src/scripts/selection-logic';
import type { Chat, Message, SendTextParams } from '../../src/types/wa';

const message = (extra: Partial<Message> = {}): Message => ({
  id: 'm', chat_jid: '34600000001@s.whatsapp.net', sender_jid: '34600000001@s.whatsapp.net', sender_name: 'Ana',
  from_me: false, timestamp: 100, kind: 'text', text: 'hola', caption: null, media: null, quoted: null,
  reactions: [], status: null, edited: false, starred: false, ...extra,
});
const media = { mime: 'image/jpeg', size: 1, duration_s: 0, file_name: 'a.jpg', has_thumb: false };
const chat = (jid: string, name: string, extra: Partial<Chat> = {}): Chat => ({
  jid, name, kind: jid.endsWith('@g.us') ? 'group' : 'direct', unread: 0, pinned: false, archived: false,
  muted: false, favorite: false, last: null, ...extra,
} as Chat);
const last = (timestamp: number) => ({ last: { id: 'x', preview: '', timestamp, from_me: false, kind: 'text', status: null } }) as Partial<Chat>;
const group = '120363000000000001@g.us';
const ids = (value: Message, readOnly = false, platform: 'macos' | 'linux' = 'macos') =>
  extendedMenuGroups(value, { readOnly, platform }).flatMap((entry) => entry.actions.map((action) => action.id));

describe('reenviar', () => {
  test('rótulo según el contador', () => {
    expect(forwardedLabel(undefined)).toBe('');
    expect(forwardedLabel(4)).toBe('Reenviado');
    expect(forwardedLabel(5)).toBe('Reenviado muchas veces');
  });

  test('ver una vez, eliminados, no compatibles y envíos sin terminar no se reenvían', () => {
    expect(canForward(message())).toBe(true);
    expect(canForward(message({ kind: 'sticker', text: null, media }))).toBe(true);
    for (const extra of [
      { kind: 'deleted' }, { kind: 'location' }, { kind: 'unsupported' }, { status: 'failed' }, { status: 'pending' },
      { kind: 'image', media, view_once: true }, { kind: 'image', media: null },
    ] as Partial<Message>[]) expect(canForward(message(extra))).toBe(false);
  });

  test('destinos: sin canales, difusión, comunidades ni grupos vetados', () => {
    const chats = [
      chat('1@s.whatsapp.net', 'Álex', last(5)), chat(group, 'Cena', last(9)), chat('2@g.us', 'Avisos', last(8)),
      chat('3@newsletter', 'Canal', last(10)), chat('status@broadcast', 'Estados', last(11)),
      chat('4@g.us', 'Comunidad', { is_community: true }), chat('5@g.us', 'Zoo'),
    ];
    const found = destinations(chats, [chat('6@s.whatsapp.net', 'Alba', { contact_only: true })], '', new Set(['2@g.us']));
    expect(found.recent.map((item) => item.name)).toEqual(['Cena', 'Álex']);
    expect(found.groups.map((item) => item.name)).toEqual(['Zoo']);
    expect(found.contacts.map((item) => item.name)).toEqual(['Alba']);
    expect(destinations(chats, [], 'alex', null).recent.map((item) => item.name)).toEqual(['Álex']);
  });

  test('como mucho cinco destinos', () => {
    let selected: Chat[] = [];
    for (let n = 1; n <= 7; n += 1) selected = toggleTarget(selected, chat(`${n}@s.whatsapp.net`, `C${n}`));
    expect(selected).toHaveLength(MAX_TARGETS);
    expect(toggleTarget(selected, selected[0] as Chat)).toHaveLength(MAX_TARGETS - 1);
  });
});

describe('selección múltiple', () => {
  test('orden cronológico, grupos de fotos juntos y tope de 100', () => {
    let selected: ReadonlyMap<string, Message> = new Map();
    selected = toggleSelection(selected, [message({ id: 'b', timestamp: 200, text: 'dos' })]).next;
    selected = toggleSelection(selected, [message({ id: 'a', timestamp: 100, text: 'uno' })]).next;
    expect(selectedInOrder(selected).map((item) => item.id)).toEqual(['a', 'b']);
    expect(selectionText(selected)).toMatch(/^\[\d\d:\d\d\] Ana: uno\n\[\d\d:\d\d\] Ana: dos$/);
    const many = Array.from({ length: MAX_SELECTED - 1 }, (_, n) => message({ id: `n${n}` }));
    const result = toggleSelection(selected, many);
    expect(result.full).toBe(true);
    expect(result.next.size).toBe(2);
    expect(toggleSelection(selected, [message({ id: 'a' })]).next.size).toBe(1);
  });
});

describe('menú ampliado', () => {
  test('mensaje de grupo ajeno: privado, reenviar y seleccionar', () => {
    expect(ids(message({ chat_jid: group }))).toEqual(['reply', 'react', 'reply-private', 'message-person', 'forward', 'select', 'star', 'copy']);
  });

  test('en el chat propio de una persona no hay acciones de grupo', () => {
    expect(ids(message())).not.toContain('reply-private');
    expect(ids(message({ chat_jid: group, from_me: true }))).not.toContain('message-person');
  });

  test('copiar imagen en ambos sistemas y compartir solo en macOS', () => {
    const image = message({ kind: 'image', text: null, media });
    expect(ids(image, true)).toEqual(['view', 'forward', 'select', 'copy-image', 'save', 'share']);
    expect(ids(image, true, 'linux')).toEqual(['view', 'forward', 'select', 'copy-image', 'save']);
    const once = message({ kind: 'image', text: null, media, view_once: true });
    expect(ids(once, true)).not.toContain('copy-image');
    expect(ids(once, true)).not.toContain('forward');
    expect(ids(message({ kind: 'deleted', text: null }))).toEqual([]);
  });
});

describe('responder en privado', () => {
  const quoted = message({ id: 'g1', chat_jid: group });
  const person = '34600000001@s.whatsapp.net';

  test('la cita solo llega al chat de su autor', () => {
    setPrivateReply(person, quoted);
    expect(takePrivateReply('34600000009@s.whatsapp.net')).toBeNull();
    expect(takePrivateReply(person)).toBeNull();
    setPrivateReply(person, quoted);
    expect(takePrivateReply(person)?.id).toBe('g1');
  });

  test('el envío lleva el grupo citado y el de siempre no', async () => {
    const sent: SendTextParams[] = [];
    const outbox = new ConversationOutbox(async (params) => { sent.push(params); return { message: message() }; });
    for (const [n, replyTo] of [quoted, message({ id: 'p1' })].entries()) {
      const pending = createPendingMessage({ chatJid: person, text: 'sí', replyTo, clientId: `a4d278af-4338-4c13-9861-8902f7d0f40${n}`, timestamp: 1 });
      await outbox.send(pending, true, () => {});
    }
    expect(sent[0]?.reply_chat_jid).toBe(group);
    expect(sent[1] && 'reply_chat_jid' in sent[1]).toBe(false);
  });
});
