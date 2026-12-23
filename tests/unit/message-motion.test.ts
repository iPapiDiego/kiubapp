import { describe, expect, test } from 'bun:test';
import {
  createMessageMotion, decideArrivals, freshReactions, type MotionInput,
} from '../../src/scripts/message-motion';
import type { Message } from '../../src/types/wa';

const NOW = 1_000_000;
const msg = (id: string, fromMe = false, timestamp = NOW): Message => ({
  id, chat_jid: 'demo@s', sender_jid: 'x', sender_name: 'Demo', from_me: fromMe, timestamp,
  kind: 'text', text: 'hola', caption: null, media: null, quoted: null, reactions: [],
  status: null, edited: false, starred: false,
});
const input = (messages: Message[], extra: Partial<MotionInput> = {}): MotionInput => ({
  chat: 'Demo', messages, atBottom: true, loading: false, historical: false, nowSeconds: NOW, ...extra,
});
const after = (before: MotionInput, next: MotionInput): string[] =>
  decideArrivals(decideArrivals(null, before).snapshot, next).animate;
const base = [msg('a', false, NOW - 500)];

describe('qué mensajes se animan', () => {
  test('mensaje propio o recibido que llega cerca del final', () => {
    expect(after(input(base), input([...base, msg('b'), msg('c', true)]))).toEqual(['b', 'c']);
  });
  test('primer mensaje de un chat vacío', () => {
    expect(after(input([]), input([msg('b')]))).toEqual(['b']);
  });
  test('no anima la carga inicial, el historial ni el cambio de chat', () => {
    expect(decideArrivals(null, input(base)).animate).toEqual([]);
    expect(after(input([], { loading: true }), input(base))).toEqual([]);
    expect(after(input(base), input([msg('old', false, NOW - 9000), ...base]))).toEqual([]);
    expect(after(input(base), input([msg('b')], { chat: 'Otro' }))).toEqual([]);
  });
  test('no anima lejos del final ni al saltar a una cita o volver de ella', () => {
    const more = [...base, msg('b')];
    expect(after(input(base), input(more, { atBottom: false }))).toEqual([]);
    expect(after(input(base), input(more, { historical: true }))).toEqual([]);
    expect(after(input(base, { historical: true }), input(more))).toEqual([]);
  });
  test('la confirmación con otro id no repite la animación', () => {
    expect(after(input([...base, msg('local', true)]), input([...base, msg('server', true)]))).toEqual([]);
  });
  test('un lote grande es una resincronización', () => {
    const many = ['1', '2', '3', '4', '5'].map((id) => msg(id));
    expect(after(input(base), input([...base, ...many]))).toEqual([]);
  });
});

describe('marcas de un solo uso', () => {
  test('reciclar la fila no repite y una marca vieja caduca', () => {
    let now = 0;
    const motion = createMessageMotion(() => now);
    motion.observe(input(base));
    motion.observe(input([...base, msg('b')]));
    expect(motion.take(['b'])).toBe(true);
    expect(motion.take(['b'])).toBe(false);
    motion.observe(input([...base, msg('b'), msg('c')]));
    now = 1000;
    expect(motion.take(['c'])).toBe(false);
  });
});

test('solo rebotan reacciones nuevas o que suben', () => {
  const r = (emoji: string, count: number) => ({ emoji, count, from_me: false });
  expect(freshReactions([r('👍', 1), r('🔥', 2)], [r('👍', 2), r('🔥', 1), r('🎉', 1)])).toEqual(['👍', '🎉']);
});
