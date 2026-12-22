import { describe, expect, test } from 'bun:test';
import { demoMessagesAround, demoMessagesSearch } from '../../src/lib/tauri/demo-search';
import { demoChatsFor } from '../../src/scripts/demo-chats';

describe('búsqueda de mensajes demo', () => {
  test('busca texto y devuelve el tramo del resultado', () => {
    const chat = demoChatsFor(false)[0];
    if (!chat) throw new Error('Falta el chat demo');
    const page = demoMessagesSearch({ chat_jid: chat.jid, text: '  CRISTALINA ', limit: 1, before: null });
    expect(page.results).toHaveLength(1);
    const result = page.results[0];
    if (!result) throw new Error('Falta el resultado demo');
    const around = demoMessagesAround({ chat_jid: chat.jid, message_id: result.id, limit: 3 });
    expect(around.messages.some((message) => message.id === result.id)).toBe(true);
  });

  test('rechaza búsquedas breves y límites inválidos', () => {
    const chat = demoChatsFor(false)[0];
    if (!chat) throw new Error('Falta el chat demo');
    expect(() => demoMessagesSearch({ chat_jid: chat.jid, text: 'a', limit: 10, before: null })).toThrow();
    expect(() => demoMessagesAround({ chat_jid: chat.jid, message_id: 'demo-1', limit: 101 })).toThrow();
  });
});
