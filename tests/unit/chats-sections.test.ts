import { describe, expect, test } from 'bun:test';
import type { Chat } from '../../src/types/wa';
import {
  chatRouteSection,
  chatSection,
  emptyChatBuckets,
  placeChatInBuckets,
  removeChatFromBuckets,
  sortChats,
  unarchiveInBuckets,
  unreadTotalFor,
} from '../../src/scripts/chats-logic';

function chat(overrides: Partial<Chat> & { jid: string }): Chat {
  return {
    name: overrides.jid,
    kind: 'direct',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    ...overrides,
  };
}
const last = (timestamp: number) => ({
  preview: 'hola', from_me: false, timestamp, status: null,
});

describe('clasificación de chats por sección', () => {
  test('canales, comunidades, grupos de comunidad y chats normales', () => {
    expect(chatSection(chat({ jid: '1@s.whatsapp.net' }))).toBe('chats');
    expect(chatSection(chat({ jid: '2@g.us', kind: 'group' }))).toBe('chats');
    expect(chatSection(chat({ jid: '3@newsletter', kind: 'channel' }))).toBe('channels');
    expect(chatSection(chat({ jid: '4@g.us', kind: 'group', is_community: true }))).toBe('communities');
    expect(chatSection(chat({ jid: '5@g.us', kind: 'group', community_jid: '4@g.us' }))).toBe('communities');
  });

  test('ruta al abrir un chat: archivado va a Archivados y canal a Canales', () => {
    expect(chatRouteSection(chat({ jid: '1@newsletter', kind: 'channel' }))).toBe('channels');
    expect(chatRouteSection(chat({ jid: '1@newsletter', kind: 'channel', archived: true }))).toBe('archived');
    expect(chatRouteSection(chat({ jid: '2@g.us', kind: 'group', community_jid: '9@g.us' }))).toBe('communities');
    expect(chatRouteSection(null, '123@newsletter')).toBe('channels');
    expect(chatRouteSection(null, '123@g.us')).toBe('chats');
  });
});

describe('chat_upsert mueve cada chat a su lista sin duplicarlo', () => {
  test('un canal, una comunidad y un grupo normal quedan separados', () => {
    let buckets = emptyChatBuckets();
    buckets = placeChatInBuckets(buckets, chat({ jid: 'c', kind: 'channel', name: 'Canal' }));
    buckets = placeChatInBuckets(buckets, chat({ jid: 'p', kind: 'group', is_community: true }));
    buckets = placeChatInBuckets(buckets, chat({ jid: 'g', kind: 'group', community_jid: 'p', is_announcement: true }));
    buckets = placeChatInBuckets(buckets, chat({ jid: 'd', name: 'Persona' }));
    expect(buckets.channels.map((item) => item.jid)).toEqual(['c']);
    expect([...buckets.communities.map((item) => item.jid)].sort()).toEqual(['g', 'p']);
    expect(buckets.chats.map((item) => item.jid)).toEqual(['d']);
    expect(buckets.archived).toEqual([]);
  });

  test('al salir de una comunidad el grupo pasa a Chats y sale de Comunidades', () => {
    let buckets = emptyChatBuckets();
    const inCommunity = chat({ jid: 'g', kind: 'group', name: 'Avisos', community_jid: 'p', is_announcement: true });
    buckets = placeChatInBuckets(buckets, inCommunity);
    expect(buckets.communities).toHaveLength(1);
    buckets = placeChatInBuckets(buckets, chat({ jid: 'g', kind: 'group', name: 'Avisos' }));
    expect(buckets.communities).toHaveLength(0);
    expect(buckets.chats.map((item) => item.jid)).toEqual(['g']);
    expect(buckets.channels).toHaveLength(0);
    expect(buckets.archived).toHaveLength(0);
  });

  test('un chat nunca aparece en dos listas tras varios upserts', () => {
    let buckets = emptyChatBuckets();
    const first = chat({ jid: 'x', kind: 'channel', name: 'Canal', last: last(10) });
    buckets = placeChatInBuckets(buckets, first);
    buckets = placeChatInBuckets(buckets, { ...first, kind: 'group', community_jid: 'p' });
    buckets = placeChatInBuckets(buckets, { ...first, kind: 'group' });
    buckets = placeChatInBuckets(buckets, { ...first, kind: 'group', archived: true });
    buckets = removeChatFromBuckets(buckets, 'x');
    const lists = [buckets.chats, buckets.channels, buckets.communities, buckets.archived];
    expect(lists.flat().filter((item) => item.jid === 'x')).toHaveLength(0);
  });

  test('archivar y desarchivar un canal conserva su sección', () => {
    let buckets = emptyChatBuckets();
    const channel = chat({ jid: 'c', kind: 'channel', name: 'UFC' });
    buckets = placeChatInBuckets(buckets, channel);
    buckets = placeChatInBuckets(buckets, { ...channel, archived: true });
    expect(buckets.channels).toHaveLength(0);
    expect(buckets.archived.map((item) => item.jid)).toEqual(['c']);
    const next = unarchiveInBuckets(buckets, 'c');
    expect(next).not.toBeNull();
    buckets = next!;
    expect(buckets.archived).toHaveLength(0);
    expect(buckets.channels.map((item) => item.jid)).toEqual(['c']);
    expect(unarchiveInBuckets(buckets, 'no-existe')).toBeNull();
  });
});

describe('contadores por sección y orden', () => {
  test('los silenciados no cuentan en los chats sin leer de su sección', () => {
    const list = [
      chat({ jid: 'a', unread: 2 }),
      chat({ jid: 'b', unread: 5, muted: true }),
      chat({ jid: 'c', unread: 1 }),
    ];
    expect(unreadTotalFor(list)).toBe(2);
  });

  test('los grupos normales sin mensajes quedan al final aunque estén fijados', () => {
    const list = [
      chat({ jid: 'empty', kind: 'group', pinned: true }),
      chat({ jid: 'old', last: last(10) }),
      chat({ jid: 'new', last: last(20), pinned: true }),
    ];
    expect(sortChats(list).map((item) => item.jid)).toEqual(['new', 'old', 'empty']);
  });
});
