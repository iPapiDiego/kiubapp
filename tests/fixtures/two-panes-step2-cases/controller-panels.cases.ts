import { describe, expect, test } from 'bun:test';
import {
  bus, chat, count, deferred, flushSync, hooks, lastArgs, mountSplit, page, resetLog, wait, windowTarget,
} from '../two-panes-step2-harness';
import type { Message, MessagesListResult, SendTextParams } from '../../../src/types/wa';

const sentMessage = (params: SendTextParams): { message: Message } => ({
  message: page(params.client_id.replaceAll('-', '').toUpperCase(), params.chat_jid, {
    from_me: true, text: params.text, status: 'sent',
  }),
});

describe('3e-2 · punto 4: leídos y avisos solo del panel activo (L5)', () => {
  test('solo marca e informa el activo, también tras cambiar de vista o de conexión', async () => {
    const { left, right } = await mountSplit();
    resetLog();
    left.events.upsertIncoming(page('nuevo', 'a'));
    await wait();
    expect(count('wa:markRead', () => true)).toBe(0);
    bus.activatePanel('left');
    flushSync();
    await wait();
    expect(count('wa:markRead', (jid) => jid === 'a')).toBe(1);
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(0);
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
    windowTarget.dispatchEvent(new Event('shell-view-changed'));
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
    right.events.upsertIncoming(page('nuevo-b', 'b'));
    await wait();
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(0);
    windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
    bus.activatePanel('right');
    flushSync();
    await wait();
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(1);
    expect(lastArgs('notif:setActiveChat')).toEqual(['b']);
  });

  test('una primera página cargada en el panel no activo espera a activarse para marcarse', async () => {
    const { left } = await mountSplit();
    resetLog();
    left.controller.openSelection(chat('d'));
    await wait();
    expect(count('wa:markRead', (jid) => jid === 'd')).toBe(0);
    bus.activatePanel('left');
    flushSync();
    await wait();
    expect(count('wa:markRead', (jid) => jid === 'd')).toBe(1);
  });
});

describe('3e-2 · punto 5: bloquear y cambiar de cuenta con dos paneles (L6)', () => {
  test('bloquear vacía ambos y las respuestas tardías no vuelven a pintar nada', async () => {
    const { left, right } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    const listGate = deferred<MessagesListResult>();
    const sendGate = deferred<{ message: Message }>();
    hooks.listImpl = (jid) => jid === 'c' ? listGate.promise : Promise.resolve({
      messages: [page(`m-${jid}`, jid)], next_before: null, pinned: null,
    });
    let params!: SendTextParams;
    hooks.sendTextImpl = (value) => {
      params = value;
      return sendGate.promise;
    };
    bus.selectConversation(chat('c'));
    await wait();
    const sending = left.controller.send('tarde');
    await wait(0);
    windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    flushSync();
    await wait();
    expect([left.controller.chat, right.controller.chat]).toEqual([null, null]);
    expect([left.controller.messages.length, right.controller.messages.length]).toEqual([0, 0]);
    expect([bus.panelSelection('left'), bus.panelSelection('right')]).toEqual([null, null]);
    listGate.resolve({ messages: [page('tardia', 'c')], next_before: null, pinned: null });
    sendGate.resolve(sentMessage(params));
    await sending;
    await wait();
    left.events.upsertIncoming(page('intruso', 'c'));
    await wait();
    expect([left.controller.chat, right.controller.chat]).toEqual([null, null]);
    expect([left.controller.messages.length, right.controller.messages.length]).toEqual([0, 0]);
  });

  test('cambiar de cuenta vacía ambos y ninguna respuesta tardía pinta nada', async () => {
    const { left, right } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    const sendGate = deferred<{ message: Message }>();
    let params!: SendTextParams;
    hooks.sendTextImpl = (value) => {
      params = value;
      return sendGate.promise;
    };
    const sending = left.controller.send('tarde');
    await wait(0);
    resetLog();
    hooks.accountListener!({ type: 'reset', generation: 2 });
    await wait();
    expect([left.controller.chat, right.controller.chat]).toEqual([null, null]);
    expect([left.controller.messages.length, right.controller.messages.length]).toEqual([0, 0]);
    expect([bus.panelSelection('left'), bus.panelSelection('right')]).toEqual([null, null]);
    expect(count('media:clearMediaUi', () => true)).toBe(1);
    sendGate.resolve(sentMessage(params));
    await sending;
    await wait();
    left.events.upsertIncoming(page('intruso', 'a'));
    right.events.upsertIncoming(page('intruso-b', 'b'));
    await wait();
    expect([left.controller.messages.length, right.controller.messages.length]).toEqual([0, 0]);
  });
});

describe('3e-2 · punto 8: la lista y el panel activo no se pelean (L3)', () => {
  test('activar un panel no recarga ni reabre el chat de la lista', async () => {
    const { left, right } = await mountSplit();
    resetLog();
    bus.activatePanel('left');
    flushSync();
    await wait();
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid]).toEqual(['a', 'b']);
    expect([left.controller.chat?.jid, right.controller.chat?.jid]).toEqual(['a', 'b']);
    expect(count('wa:messagesList', () => true)).toBe(0);
    // Lo que hace la lista al seguir al panel activo: selección que ya está abierta.
    bus.selectConversation(chat('a'));
    await wait();
    expect(count('wa:messagesList', () => true)).toBe(0);
    bus.activatePanel('right');
    flushSync();
    await wait();
    expect(count('wa:messagesList', () => true)).toBe(0);
    expect([left.controller.chat?.jid, right.controller.chat?.jid]).toEqual(['a', 'b']);
  });
});
