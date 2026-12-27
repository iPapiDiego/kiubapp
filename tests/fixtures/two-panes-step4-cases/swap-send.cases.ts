/** Paso 4: un envío de texto en curso acaba en la burbuja de su chat tras el intercambio. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  bus, cleanup, hooks, mountSplit, page, wait,
} from '../two-panes-step2-harness';
import type { Message } from '../../../src/types/wa';

beforeEach(cleanup);
afterEach(cleanup);

describe('3e-4 · swapPanels durante un envío', () => {
  test('un envío de texto en curso acaba en la burbuja de su chat', async () => {
    let resolveSend!: (value: { message: Message }) => void;
    hooks.sendTextImpl = () => new Promise<{ message: Message }>((done) => { resolveSend = done; });
    const { left, right } = await mountSplit();
    await wait(10);
    const sending = left.controller.send('hola a');
    await wait(10);
    expect(left.controller.messages.some((m) => m.text === 'hola a' && m.status === 'pending')).toBe(true);
    bus.swapPanels();
    await wait(10);
    expect(right.controller.chat?.jid).toBe('a');
    expect(right.controller.messages.some((m) => m.text === 'hola a' && m.status === 'pending')).toBe(true);
    resolveSend({
      message: page('enviado-a', 'a', { from_me: true, text: 'hola a', status: 'sent' }),
    });
    await sending;
    await wait(20);
    expect(right.controller.messages.some((m) => m.id === 'enviado-a' && m.status === 'sent')).toBe(true);
    expect(right.controller.messages.some((m) => m.text === 'hola a' && m.status === 'pending')).toBe(false);
    expect(left.controller.messages.every((m) => m.text !== 'hola a' && m.chat_jid === 'b')).toBe(true);
  });
});
