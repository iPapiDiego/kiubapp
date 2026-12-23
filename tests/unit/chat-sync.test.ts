import { describe, expect, test } from 'bun:test';
import { answeredTyping } from '../../src/scripts/chats-logic';
import { planRowMoves, snapshot } from '../../src/scripts/list-motion';
import type { Chat } from '../../src/types/wa';

const last = (timestamp: number, preview = 'hola', from_me = false) => ({
  last: { preview, from_me, timestamp, status: null },
});

describe('«Escribiendo…» en la lista', () => {
  test('lo quita un mensaje ajeno nuevo, aunque llegue en el mismo segundo', () => {
    expect(answeredTyping(last(1), last(2))).toBe(true);
    expect(answeredTyping(null, last(2))).toBe(true);
    expect(answeredTyping(last(2, 'uno'), last(2, 'dos'))).toBe(true);
  });
  test('no lo quita un mensaje propio ni un cambio sin mensaje nuevo', () => {
    expect(answeredTyping(last(1), last(2, 'hola', true))).toBe(false);
    expect(answeredTyping(last(2), last(2))).toBe(false);
    expect(answeredTyping(last(3), last(2))).toBe(false);
    expect(answeredTyping(last(1), { last: null })).toBe(false);
  });
});

describe('la actividad por llamada cuenta al reordenar', () => {
  const chat = (jid: string, call?: number): Pick<Chat, 'jid' | 'last' | 'call'> => ({
    jid, ...last(10),
    call: call === undefined ? undefined : { direction: 'missed', kind: 'voice', timestamp: call, duration_s: 0 },
  });
  const state = (chats: ReturnType<typeof chat>[]) =>
    snapshot({ chats, start: 0, end: 8, rowHeight: 72, context: 'all' });
  const before = state(['a', 'b', 'c', 'd', 'e'].map((jid) => chat(jid)));

  test('una llamada sube su fila', () => {
    const next = state([chat('c', 20), chat('a'), chat('b'), chat('d'), chat('e')]);
    expect(next.stamps.get('c')).toBe(20);
    expect(planRowMoves(before, next, 1000).map((move) => move.jid)).toEqual(['c', 'a', 'b']);
  });
  test('muchas llamadas a la vez son una sincronización: no se anima', () => {
    const next = state([chat('e', 24), chat('d', 23), chat('c', 22), chat('b', 21), chat('a')]);
    expect(planRowMoves(before, next, 1000)).toEqual([]);
  });
});
