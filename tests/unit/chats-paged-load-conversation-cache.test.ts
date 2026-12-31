import { describe, expect, test } from 'bun:test';
import type { Chat, Message } from '../../src/types/wa';
import {
  appendChatPage, CHATS_PAGE_LIMIT, setInboxIncomplete, unreadTotalFor, unreadTotalOfSection,
} from '../../src/scripts/chats-logic';
import {
  applyCachedDeletion, applyCachedEdit, applyCachedReaction, ConversationCache,
  mergeReloadedMessages, type CachedConversation,
} from '../../src/scripts/conversation-cache';

function chat(jid: string, overrides: Partial<Chat> = {}): Chat {
  return {
    jid, name: jid, kind: 'direct', last: null, unread: 0, pinned: false, archived: false,
    muted: false, favorite: false, ...overrides,
  };
}

function msg(id: string, jid = 'a', timestamp = Number(id.replace(/\D/g, '')) || 1, extra: Partial<Message> = {}): Message {
  return {
    id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp,
    kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
    status: null, edited: false, starred: false, ...extra,
  };
}

describe('E3-B · lista de chats por páginas', () => {
  test('el límite de página es una constante única de 500', () => {
    expect(CHATS_PAGE_LIMIT).toBe(500);
  });

  test('appendChatPage añade al final sin mover ni duplicar', () => {
    const first = [chat('a'), chat('b')];
    const second = appendChatPage(first, [chat('b'), chat('c')]);
    expect(second.map((item) => item.jid)).toEqual(['a', 'b', 'c']);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
    const seen = new Set<string>();
    appendChatPage([], [chat('a'), chat('b')], seen);
    expect(appendChatPage([chat('a')], [chat('a'), chat('c')], seen).map((item) => item.jid)).toEqual(['a', 'c']);
  });

  test('el número de chats sin leer se oculta mientras la carga está incompleta', () => {
    const list = [chat('a', { unread: 2 }), chat('b', { unread: 3 }), chat('c', { unread: 4, muted: true })];
    expect(unreadTotalOfSection(list)).toBe(2);
    expect(unreadTotalFor(list)).toBe(2);
    setInboxIncomplete(true);
    try {
      expect(unreadTotalFor(list)).toBe(0);
      expect(unreadTotalOfSection(list)).toBe(2);
    } finally {
      setInboxIncomplete(false);
    }
    expect(unreadTotalFor(list)).toBe(2);
  });
});

describe('E3-B · recarga de conversación guardada', () => {
  test('conserva páginas antiguas si la página nueva solapa el mensaje más antiguo', () => {
    const old = [msg('m1'), msg('m2'), msg('m3'), msg('m4')];
    const fresh = [msg('m3'), msg('m4'), msg('m5')];
    const merged = mergeReloadedMessages(old, fresh, 'antes-m1', 'antes-m3');
    expect(merged.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(merged.nextBefore).toBe('antes-m1');
  });

  test('sin solape devuelve solo la página nueva y su cursor', () => {
    const old = [msg('m1'), msg('m2')];
    const fresh = [msg('m5'), msg('m6')];
    const merged = mergeReloadedMessages(old, fresh, 'antes-m1', 'antes-m5');
    expect(merged.messages.map((m) => m.id)).toEqual(['m5', 'm6']);
    expect(merged.nextBefore).toBe('antes-m5');
    expect(mergeReloadedMessages(old, [], 'antes-m1', null)).toEqual({ messages: [], nextBefore: null });
  });

  test('sin duplicados aunque la página nueva repita filas del prefijo', () => {
    const old = [msg('m1'), msg('m3'), msg('m4')];
    const fresh = [msg('m3'), msg('m4'), msg('m5')];
    const merged = mergeReloadedMessages(old, fresh, null, 'antes-m3');
    expect(merged.messages.filter((m) => m.id === 'm3')).toHaveLength(1);
    expect(merged.nextBefore).toBeNull();
  });
});

describe('E3-B · eventos sobre la copia guardada', () => {
  test('update no cambia el orden LRU y descarta la entrada si el cambio falla', () => {
    const cache = new ConversationCache(2);
    const entry = (id: string): CachedConversation => ({ messages: [msg(`m-${id}`, id)], nextBefore: null });
    cache.set('a', entry('a'));
    cache.set('b', entry('b'));
    expect(cache.update('a', (messages) => messages)).toBe(true);
    // a sigue siendo el menos usado: al entrar c sale a, no b.
    cache.set('c', entry('c'));
    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).not.toBeNull();
    expect(cache.update('b', () => { throw new Error('no seguro'); })).toBe(false);
    expect(cache.get('b')).toBeNull();
  });

  test('edición, borrado para todos/para mí y entrada descartada si el evento no es seguro', () => {
    const cache = new ConversationCache();
    cache.set('a', { messages: [msg('m1', 'a', 1, { text: 'viejo', from_me: true })], nextBefore: 'c1' });
    // Una edición de algo que no está en la copia no añade filas.
    applyCachedEdit(cache, msg('m9', 'a', 9, { text: 'no estaba', edited: true }));
    expect(cache.get('a')?.messages.map((m) => m.id)).toEqual(['m1']);
    applyCachedEdit(cache, msg('m1', 'a', 1, { text: 'nuevo', edited: true, from_me: true }));
    expect(cache.get('a')?.messages[0]?.text).toBe('nuevo');
    applyCachedDeletion(cache, 'a', 'm1', false);
    expect(cache.get('a')?.messages[0]).toMatchObject({ kind: 'deleted', text: null });
    cache.set('a', { messages: [msg('m1', 'a', 1), msg('m2', 'a', 2)], nextBefore: null });
    applyCachedDeletion(cache, 'a', 'm1', true);
    expect(cache.get('a')?.messages.map((m) => m.id)).toEqual(['m2']);
    // Payload inválido con chat conocido: se descarta la copia, nunca queda vieja.
    applyCachedReaction(cache, { chat_jid: 'a', message_id: 'm2', reactions: 'mal' as never });
    expect(cache.get('a')).toBeNull();
  });
});

describe('E3-B · controlador y tienda reales (procesos aislados)', () => {
  test('tienda: primera página inmediata, resto sin mover filas, eventos a mitad, reinicio a mitad y recarga atómica', () => {
    const result = Bun.spawnSync(
      ['bun', 'run', 'tests/fixtures/chats-paged-load.ts'],
      { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
    );
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('chats paged load passed');
  }, 35_000);

  test('caché: eventos de chat cerrado, borrado para todos, dos paneles, ahorro y recarga', () => {
    const result = Bun.spawnSync(
      ['bun', 'run', 'tests/fixtures/conversation-cache-events.ts'],
      { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
    );
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('conversation cache events passed');
  }, 35_000);

  test('ChatListPane: no reconcilia con la lista incompleta y cierra paneles al completar si el chat falta', () => {
    const result = Bun.spawnSync(
      ['bun', 'run', 'tests/fixtures/chats-panes-reconcile.ts'],
      { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
    );
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('chats panes reconcile passed');
  }, 35_000);
});
