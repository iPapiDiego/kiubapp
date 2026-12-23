import { describe, expect, test } from 'bun:test';
import { callLabel, callsInWindow, lastActivity, officialCallError } from '../../src/scripts/call-log';
import { sortChats, upsertChat } from '../../src/scripts/chats-logic';
import { buildConversationRows, estimateRowHeight, CALL_ROW_HEIGHT } from '../../src/scripts/conversation-rows';
import { findMessageRow } from '../../src/scripts/conversation-jump';
import { createIncomingCall, RING_MS } from '../../src/scripts/incoming-call';
import type { Chat, Message, WaCall, WaIncomingCall } from '../../src/types/wa';

const DAY = 86_400;
const NOW = 1_797_800_000;

const message = (id: string, timestamp: number): Message => ({
  id, timestamp, chat_jid: 'c', sender_jid: 'c', sender_name: '', from_me: false, kind: 'text',
  text: 'hola', caption: null, media: null, quoted: null, reactions: [], status: null,
  edited: false, starred: false,
});
const call = (id: string, timestamp: number, extra: Partial<WaCall> = {}): WaCall => ({
  id, timestamp, chat_jid: 'c', name: 'Prueba', direction: 'missed', kind: 'voice', duration_s: null, ...extra,
});
const chat = (jid: string, at: number, extra: Partial<Chat> = {}): Chat => ({
  jid, name: jid, kind: 'direct', unread: 0, pinned: false, archived: false, muted: false, favorite: false,
  last: { preview: 'texto', from_me: true, timestamp: at, status: 'read' }, ...extra,
});

describe('registro de llamadas en el chat', () => {
  test('etiquetas', () => {
    expect(callLabel(call('a', 1))).toBe('Llamada perdida');
    expect(callLabel(call('a', 1, { kind: 'video', direction: 'out', duration_s: 300 }))).toBe('Videollamada saliente · 5 min');
    expect(callLabel(call('a', 1, { direction: 'in' }))).toBe('Llamada entrante');
  });

  test('cada llamada cae en su fecha, entre los mensajes, y sin duplicar días', () => {
    const rows = buildConversationRows(
      [message('m1', NOW - 100), message('m2', NOW)], NOW, false,
      [call('new', NOW + 10), call('mid', NOW - 50), call('old', NOW - 3 * DAY)],
    );
    expect(rows.map((row) => (row.kind === 'day' ? 'day' : row.key))).toEqual(
      ['day', 'call:old', 'day', 'm1', 'call:mid', 'm2', 'call:new'],
    );
    expect(estimateRowHeight(rows[1]!, 700)).toBe(CALL_ROW_HEIGHT);
    expect(findMessageRow(rows, 'call:old')).toBe(-1);
  });

  test('sin llamadas las filas son las de siempre', () => {
    const rows = buildConversationRows([message('m1', NOW)], NOW);
    expect(rows.map((row) => row.kind)).toEqual(['day', 'message']);
  });

  test('la paginación solo mete las llamadas del tramo cargado', () => {
    const calls = [call('old', 10), call('in', 150), call('new', 500)];
    const messages = [message('a', 100), message('b', 200)];
    const view = { loading: false, failed: false, hasMore: true, historical: false };
    const ids = (list: WaCall[]) => list.map((item) => item.id);
    expect(ids(callsInWindow(calls, messages, view))).toEqual(['in', 'new']);
    expect(ids(callsInWindow(calls, messages, { ...view, hasMore: false }))).toEqual(['old', 'in', 'new']);
    expect(ids(callsInWindow(calls, messages, { ...view, historical: true }))).toEqual(['in']);
    expect(callsInWindow(calls, messages, { ...view, loading: true })).toEqual([]);
  });

  test('la lista ordena y previsualiza con la llamada sin tocar los no leídos', () => {
    const withCall = chat('a', 100, { call: { direction: 'missed', kind: 'voice', timestamp: 300, duration_s: null } });
    const other = chat('b', 200);
    expect(sortChats([other, withCall]).map((item) => item.jid)).toEqual(['a', 'b']);
    expect(upsertChat([withCall], other).map((item) => item.jid)).toEqual(['a', 'b']);
    expect(lastActivity(withCall)).toEqual({ preview: 'Llamada perdida', from_me: false, timestamp: 300, status: null });
    expect(lastActivity(chat('c', 400, { call: withCall.call }))?.preview).toBe('texto');
    expect(withCall.unread).toBe(0);
  });

  test('app oficial ausente', () => {
    expect(officialCallError('official_app_missing')).toContain('no está instalado');
    expect(officialCallError('otro')).toBe('No se pudo abrir WhatsApp oficial.');
  });
});

describe('aviso global de llamada', () => {
  const incoming = (id: string): WaIncomingCall => ({ call_id: id, chat_jid: 'c', name: 'Prueba', kind: 'voice', muted: false });
  function setup() {
    const seen: (string | null)[] = [];
    const timers: { task: () => void; ms: number }[] = [];
    const state = createIncomingCall(
      (value) => seen.push(value?.call_id ?? null),
      (task, ms) => timers.push({ task, ms }) as unknown as ReturnType<typeof setTimeout>,
      () => {},
    );
    return { seen, timers, state };
  }

  test('la oferta doble avisa una vez y el final la cierra', () => {
    const { seen, state } = setup();
    state.ring(incoming('a'));
    state.ring(incoming('a'));
    state.end('otra');
    state.end('a');
    state.ring(incoming('a'));
    expect(seen).toEqual(['a', null]);
  });

  test('se cierra sola a los 60 s y un final adelantado impide el aviso', () => {
    const { seen, timers, state } = setup();
    state.ring(incoming('a'));
    expect(timers[0]?.ms).toBe(RING_MS);
    timers[0]?.task();
    state.end('b');
    state.ring(incoming('b'));
    expect(seen).toEqual(['a', null]);
  });
});
