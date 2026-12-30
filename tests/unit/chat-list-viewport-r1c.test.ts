import { afterEach, describe, expect, test } from 'bun:test';
import { createChatListActions } from '../../src/scripts/chat-list-actions';

const OriginalObserver = globalThis.ResizeObserver;
afterEach(() => { globalThis.ResizeObserver = OriginalObserver; });

describe('restauración de la lista de chats', () => {
  test('restaura la posición al recrear el desplazable y al volver a mostrarlo', () => {
    let resize = () => {};
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
    const state = { scrollTop: 1800, viewportHeight: 500 } as any;
    const element = { scrollTop: 0, clientHeight: 500 } as HTMLDivElement;
    const actions = createChatListActions({ state, refs: { scroller: () => element } } as any);
    const stop = actions.observeViewport();
    expect(element.scrollTop).toBe(1800);
    Object.defineProperty(element, 'clientHeight', { value: 0, configurable: true });
    element.scrollTop = 0;
    resize();
    expect(state.scrollTop).toBe(1800);
    Object.defineProperty(element, 'clientHeight', { value: 500, configurable: true });
    resize();
    expect(element.scrollTop).toBe(1800);
    expect(state.viewportHeight).toBe(500);
    stop?.();
  });
});

test('el chat abierto se conserva cuando otra sección cambia la conversación', () => {
  const state = { sectionActive: false, activeJid: '123@s.whatsapp.net', selectedContactJid: null } as any;
  const actions = createChatListActions({ state, refs: {}, lists: () => ({ active: [], archived: [] }) } as any);
  actions.followConversation(null);
  expect(state.activeJid).toBe('123@s.whatsapp.net');
});

test('ignora desplazamiento al esconder la sección', () => {
  const state = { sectionActive: false, scrollTop: 1800 } as any;
  const element = { clientHeight: 500, scrollTop: 0 } as HTMLDivElement;
  const actions = createChatListActions({ state, refs: { scroller: () => element } } as any);
  actions.recordScroll();
  expect(state.scrollTop).toBe(1800);
});

test('no pinta una ventana vacía si la lista encoge mientras conserva desplazamiento', async () => {
  const { computeVirtualWindow } = await import('../../src/scripts/chats-logic');
  const window = computeVirtualWindow({ scrollTop: 5000, viewportHeight: 400, count: 20, rowHeight: 60 });
  expect(window.start).toBeLessThan(window.end);
  expect(window.end).toBe(20);
  const long = computeVirtualWindow({ scrollTop: 50000, viewportHeight: 400, count: 100, rowHeight: 60 });
  expect(long.start).toBeLessThan(long.end);
  expect(long.end).toBe(100);
  expect(long.start).toBeGreaterThan(0);
});
