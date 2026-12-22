import { describe, expect, test } from 'bun:test';
import { ConversationOutbox } from '../../src/scripts/conversation-outbox';
import { ConversationSearch } from '../../src/scripts/conversation-search';
import { createPendingMessage } from '../../src/scripts/conversation-logic';
import type { Message } from '../../src/types/wa';

describe('regresiones de búsqueda y reintento', () => {
  test('primer Enter selecciona el primer resultado y después navega', async () => {
    const search = new ConversationSearch('a', () => {}, async () => ({ results: ['uno', 'dos'].map((id) => ({ id, sender_jid: '', sender_name: '', timestamp: 1, from_me: false, kind: 'text', snippet: id })), next_cursor: null }));
    search.setQuery('ab'); await new Promise((r) => setTimeout(r, 270));
    expect(search.index).toBe(-1); expect((await search.move(1))?.id).toBe('uno');
    expect(search.index).toBe(0); expect((await search.move(1))?.id).toBe('dos');
    expect((await search.move(-1))?.id).toBe('uno'); search.reset();
  });
  test('eliminación cancela el resultado pendiente y distingue reintento de envío inicial', async () => {
    let finish!: (value: { message: Message }) => void;
    const box = new ConversationOutbox(() => new Promise((r) => { finish = r; }));
    const pending = createPendingMessage({ chatJid: 'a', text: 'texto', clientId: '12345678-1234-4abc-8def-123456789abc', timestamp: 1 });
    const states: Message[] = []; const first = box.send(pending, true, (message) => states.push(message));
    expect(box.isRetrying('a', pending.id)).toBe(false);
    finish({ message: { ...pending, status: 'sent' } }); await first;
    const failed = { ...pending, status: 'failed' as const }; box.put(failed);
    const retry = box.send(failed, true, (message) => states.push(message));
    expect(box.isRetrying('a', pending.id)).toBe(true); box.remove('a', pending.id);
    finish({ message: { ...pending, status: 'sent' } }); await retry;
    expect(box.merge('a', [])).toEqual([]); expect(states.at(-1)?.status).toBe('pending');
  });
});
