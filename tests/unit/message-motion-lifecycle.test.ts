import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  ENTER_MS, createMessageMotion, createTypingExit, decideArrivals, enterRow, type MotionInput, type TypingPhase,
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
const base = [msg('a', false, NOW - 500)];

function fakeRow() {
  const classes = new Set<string>();
  const listeners = new Map<string, (event: unknown) => void>();
  const vars = new Map<string, string>();
  const node = {
    classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
    style: { setProperty: (k: string, v: string) => vars.set(k, v), removeProperty: (k: string) => vars.delete(k) },
    addEventListener: (type: string, run: (event: unknown) => void) => listeners.set(type, run),
    removeEventListener: (type: string) => listeners.delete(type),
  } as unknown as HTMLElement;
  const emit = (type: string, animationName: string) => listeners.get(type)?.({ animationName });
  return { node, classes, listeners, vars, emit };
}
const params = (take: () => boolean | number = () => true) => ({ take, className: 'msg-enter-in' });

describe('la entrada siempre termina', () => {
  for (const type of ['animationend', 'animationcancel']) {
    test(`se retira con ${type} y no con la de un hijo`, () => {
      const row = fakeRow();
      enterRow(row.node, params());
      row.emit(type, 'reaction-pop');
      expect(row.classes.has('msg-enter-in')).toBe(true);
      row.emit(type, 'msg-in-left');
      expect(row.classes.size).toBe(0);
      expect(row.listeners.size).toBe(0);
    });
  }
  test('sin ningún evento se retira por plazo', async () => {
    const row = fakeRow();
    enterRow(row.node, params());
    await Bun.sleep(ENTER_MS + 150);
    expect(row.classes.size).toBe(0);
  });
  test('al destruir la fila no queda nada', () => {
    const row = fakeRow();
    enterRow(row.node, params(() => 80))?.destroy();
    expect(row.classes.size + row.listeners.size + row.vars.size).toBe(0);
  });
  test('la duración coincide con la del CSS', () => {
    const css = readFileSync(new URL('../../src/styles/motion.css', import.meta.url), 'utf8');
    expect(css).toContain(`--motion-message: ${ENTER_MS}ms`);
  });
});

describe('confirmación a mitad de la entrada', () => {
  const sent = () => {
    let now = 0;
    const motion = createMessageMotion(() => now);
    motion.observe(input(base));
    motion.observe(input([...base, msg('local', true)]));
    expect(motion.enter(['local'])).toBe(0);
    return { motion, at: (value: number) => { now = value; } };
  };
  test('la fila nueva continúa donde iba la anterior', () => {
    const { motion, at } = sent();
    at(80);
    motion.observe(input([...base, msg('server', true)]));
    expect(motion.enter(['server'])).toBe(80);
    const row = fakeRow();
    enterRow(row.node, params(() => 80));
    expect(row.vars.get('--msg-delay')).toBe('-80ms');
  });
  test('terminada la entrada, confirmar no anima de nuevo', () => {
    const { motion, at } = sent();
    at(ENTER_MS);
    motion.observe(input([...base, msg('server', true)]));
    expect(motion.enter(['server'])).toBe(false);
  });
});

describe('«escribiendo…» y el mensaje', () => {
  test('avisa de un mensaje ajeno aunque no se esté al final', () => {
    const before = decideArrivals(null, input(base)).snapshot;
    expect(decideArrivals(before, input([...base, msg('b')], { atBottom: false })).incoming).toBe(true);
    expect(decideArrivals(before, input([...base, msg('c', true)])).incoming).toBe(false);
    expect(decideArrivals(before, input([msg('old', false, NOW - 9000), ...base])).incoming).toBe(false);
    expect(decideArrivals(before, input([...base, msg('b')], { chat: 'Otro' })).incoming).toBe(false);
  });
  test('un mensaje durante la salida la retira al momento y otra actualización no la alarga', async () => {
    const phases: TypingPhase[] = [];
    const typing = createTypingExit((phase) => phases.push(phase));
    typing.update(true, false);
    typing.update(false, false);
    typing.update(false, false);
    expect(phases).toEqual(['on', 'leaving']);
    typing.update(false, true);
    expect(phases.at(-1)).toBe('off');
    typing.dispose();
  });
});
