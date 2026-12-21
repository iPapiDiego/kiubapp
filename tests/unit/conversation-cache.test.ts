import { describe, expect, test } from 'bun:test';
import {
  CONVERSATION_CACHE_LIMIT,
  ConversationCache,
  type CachedConversation,
} from '../../src/scripts/conversation-cache';
import type { Message } from '../../src/types/wa';

function entry(id: string): CachedConversation {
  const message: Message = {
    id,
    chat_jid: `${id}@s.whatsapp.net`,
    sender_jid: `${id}@s.whatsapp.net`,
    sender_name: 'Contacto',
    from_me: false,
    timestamp: 1,
    kind: 'text',
    text: id,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
  };
  return { messages: [message], nextBefore: null };
}

describe('caché en memoria de chats abiertos', () => {
  test('guarda hasta 20 chats y desaloja el menos usado', () => {
    const cache = new ConversationCache();
    for (let i = 0; i < CONVERSATION_CACHE_LIMIT; i += 1) {
      cache.set(`chat-${i}`, entry(`chat-${i}`));
    }
    expect(cache.size).toBe(20);
    expect(cache.get('chat-0')?.messages[0]?.text).toBe('chat-0');
    cache.set('chat-20', entry('chat-20'));
    expect(cache.size).toBe(20);
    expect(cache.get('chat-1')).toBeNull();
    expect(cache.get('chat-0')).not.toBeNull();
    expect(cache.get('chat-20')).not.toBeNull();
  });

  test('actualizar un chat existente no aumenta el tamaño y vaciar lo limpia', () => {
    const cache = new ConversationCache(2);
    cache.set('a', entry('a'));
    cache.set('b', entry('b'));
    cache.set('a', { messages: [], nextBefore: 'cursor' });
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toEqual({ messages: [], nextBefore: 'cursor' });
    cache.delete('a');
    expect(cache.get('a')).toBeNull();
    expect(cache.size).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
