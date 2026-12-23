import { describe, expect, test } from 'bun:test';
import { ConversationOutbox, clientIdFromMessageId } from '../../src/scripts/conversation-outbox';
import { receiveInWindow } from '../../src/scripts/conversation-history';
import { ConversationSearch, searchExcerpt } from '../../src/scripts/conversation-search';
import { createPendingMessage } from '../../src/scripts/conversation-logic';
import type { Message, MessagesSearchResult, SendTextParams } from '../../src/types/wa';

const uuid = '12345678-1234-4abc-8def-123456789abc';
const pending = (chatJid = 'one'): Message => createPendingMessage({ chatJid, text: 'Hola', clientId: uuid, timestamp: 1 });
const result = (id: string): MessagesSearchResult => ({ results: [{ id, sender_jid: '', sender_name: '', timestamp: 1, from_me: false, kind: 'text', snippet: id }], next_cursor: null });
const pause = () => new Promise((resolve) => setTimeout(resolve, 270));

describe('outbox en memoria', () => {
  test('conserva fallidos por chat, fusiona sin duplicar y limpia', () => {
    const box = new ConversationOutbox(); const failed = { ...pending(), status: 'failed' as const };
    box.put(failed); expect(box.merge('two', [])).toEqual([]);
    expect(box.merge('one', [failed])).toEqual([failed]);
    box.clear(); expect(box.merge('one', [])).toEqual([]);
  });
  test('recupera solo UUID válido y no ofrece ids extraños', () => {
    expect(clientIdFromMessageId(pending().id)).toBe(uuid);
    expect(clientIdFromMessageId('123')).toBeNull();
    expect(clientIdFromMessageId(pending().id.toLowerCase())).toBeNull();
  });
  test('reintenta con misma cita y client_id sin doble envío', async () => {
    let resolve!: (value: { message: Message }) => void; const calls: SendTextParams[] = [];
    const box = new ConversationOutbox((params) => { calls.push(params); return new Promise((r) => { resolve = r; }); });
    const failed = { ...pending(), status: 'failed' as const, quoted: { id: 'quoted', sender_name: 'A', preview: 'x' } };
    const first = box.send(failed, true, () => {}); const second = box.send(failed, true, () => {});
    expect(calls).toEqual([{ chat_jid: 'one', text: 'Hola', reply_to: 'quoted', client_id: uuid }]);
    resolve({ message: { ...failed, status: 'sent' } }); await Promise.all([first, second]);
    expect(box.merge('one', [])).toEqual([]);
  });
  test('bloqueo invalida una respuesta en vuelo', async () => {
    let resolve!: (value: { message: Message }) => void;
    const box = new ConversationOutbox(() => new Promise((r) => { resolve = r; })); const seen: Message[] = [];
    const message = pending(); const request = box.send(message, true, (item) => seen.push(item));
    box.clear(); resolve({ message: { ...message, status: 'sent' } }); await request;
    expect(seen).toHaveLength(1); expect(box.merge('one', [])).toEqual([]);
  });
});

describe('búsqueda', () => {
  test('descarta respuestas antiguas y borra al cerrar', async () => {
    const waiting: ((value: MessagesSearchResult) => void)[] = [];
    const search = new ConversationSearch('one', () => {}, () => new Promise((r) => waiting.push(r)));
    search.setQuery('primero'); await pause(); search.setQuery('segundo'); await pause();
    waiting[1]!(result('nuevo')); await Promise.resolve(); waiting[0]!(result('viejo')); await Promise.resolve();
    expect(search.results[0]?.id).toBe('nuevo'); search.reset(); expect(search.results).toEqual([]);
  });
  test('pagina, navega y resalta sin HTML', async () => {
    const search = new ConversationSearch('one', () => {}, async (p) => p.before ? result('dos') : { ...result('uno'), next_cursor: 'cursor' });
    search.setQuery('hola'); await pause(); expect(search.index).toBe(-1);
    expect((await search.move(1))?.id).toBe('uno'); expect(search.index).toBe(0);
    expect((await search.move(1))?.id).toBe('dos'); expect(search.index).toBe(1);
    expect((await search.move(-1))?.id).toBe('uno'); expect(search.index).toBe(0);
    expect(searchExcerpt('<b>Camión</b>', 'camion')).toEqual(['<b>', 'Camión', '</b>']);
  });
});

test('un mensaje nuevo no se pega a un tramo antiguo', () => {
  const old = pending('one'); const incoming = { ...pending('one'), id: 'new', timestamp: 2 };
  expect(receiveInWindow([old], incoming, true)).toEqual([old]);
  expect(receiveInWindow([old], incoming, false)).toEqual([old, incoming]);
});
