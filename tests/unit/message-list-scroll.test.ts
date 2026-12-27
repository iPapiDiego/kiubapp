import { afterEach, describe, expect, test } from 'bun:test';
import {
  clearHeights, lastViewport, rememberViewport,
} from '../../src/scripts/conversation-heights';
import { layoutRows } from '../../src/scripts/message-list-window';
import {
  fakeScroller,
  frameEnvironment,
  loadRuntime,
  messageRow,
  mountController,
  resetMessageListTest,
  rowsWithHeights,
  stubGlobal,
} from '../fixtures/message-list-harness';

afterEach(() => resetMessageListTest());

describe('controlador de desplazamiento de la lista', () => {
  test('abre al final tras el primer fotograma y sigue el tamaño del viewport', async () => {
    const env = frameEnvironment();
    const state = rowsWithHeights([
      messageRow('m1'), messageRow('m2'), messageRow('m3'),
    ]);
    state.scroller = fakeScroller({ scrollHeight: 1000, clientHeight: 400, clientWidth: 800 });
    const { scroll, stop } = await mountController(state);
    expect(scroll.positioned).toBe(true);
    expect(scroll.viewportWidth).toBe(800);
    expect(scroll.viewportHeight).toBe(400);
    expect(scroll.initialised).toBe(false);
    expect(env.observers).toHaveLength(1);
    expect(env.observers[0]!.observed).toEqual([state.scroller]);
    env.runFrames();
    expect(scroll.initialised).toBe(true);
    expect(state.scroller!.scrollTop).toBe(1000);
    expect(scroll.scrollTop).toBe(1000);
    state.scroller!.clientWidth = 900;
    state.scroller!.clientHeight = 500;
    state.scroller!.scrollHeight = 1200;
    env.observers[0]!.trigger();
    expect(scroll.viewportWidth).toBe(900);
    expect(scroll.viewportHeight).toBe(500);
    expect(state.scroller!.scrollTop).toBe(1200);
    expect(scroll.scrollTop).toBe(1200);
    expect(lastViewport()).toEqual({ width: 900, height: 500 });
    stop();
    expect(env.observers[0]!.disconnected).toBe(true);
    rememberViewport(720, 600);
  });

  test('handleScroll actualiza estado, ancla visible y vuelve a estar abajo cerca del final', async () => {
    const env = frameEnvironment();
    const state = rowsWithHeights([
      messageRow('m1', 'first'), messageRow('m2', 'next'), messageRow('m3', 'next'),
    ]);
    state.olderPhase = 'done';
    state.hasMore = false;
    const { scroll } = await mountController(state);
    env.runFrames();
    state.scroller!.scrollTop = 250;
    scroll.onScroll();
    expect(scroll.scrollTop).toBe(250);
    expect(scroll.atBottom).toBe(false);
    expect(scroll.anchor).toEqual({ key: 'm3', offset: -50 });
    expect(state.onloadolderCalls).toBe(0);
    state.scroller!.scrollTop = 650;
    scroll.onScroll();
    expect(scroll.scrollTop).toBe(650);
    expect(scroll.atBottom).toBe(true);
    expect(scroll.anchor).toBeNull();
    scroll.scrollToBottom();
    expect(scroll.scrollTop).toBe(1000);
    expect(state.scroller!.scrollTop).toBe(1000);
    expect(scroll.atBottom).toBe(true);
    expect(scroll.anchor).toBeNull();
  });

  test('cerca del inicio pide antiguos con ancla estable y no repite hasta bajar la carga', async () => {
    const env = frameEnvironment();
    const runtime = await loadRuntime();
    const loading = runtime.harness.box(false);
    const state = rowsWithHeights([
      messageRow('m1', 'first'), messageRow('m2', 'next'), messageRow('m3', 'next'),
    ]);
    state.olderPhase = 'idle';
    state.loadingOlderSignal = loading;
    const { scroll, flush } = await mountController(state);
    env.runFrames();
    state.scroller!.scrollTop = 50;
    scroll.onScroll();
    expect(scroll.scrollTop).toBe(50);
    expect(scroll.atBottom).toBe(false);
    expect(scroll.anchor).toEqual({ key: 'm2', offset: 50 });
    expect(state.onloadolderCalls).toBe(1);
    scroll.onScroll();
    expect(state.onloadolderCalls).toBe(1);
    loading.value = true;
    flush();
    scroll.onScroll();
    expect(state.onloadolderCalls).toBe(1);
    loading.value = false;
    flush();
    scroll.onScroll();
    expect(state.onloadolderCalls).toBe(2);
  });

  test('el umbral mínimo es de 96 px cuando el viewport es estrecho y respeta la fase', async () => {
    const env = frameEnvironment();
    const state = rowsWithHeights([messageRow('m1'), messageRow('m2')], [100, 100]);
    state.scroller = fakeScroller({ scrollHeight: 1000, clientHeight: 60 });
    state.olderPhase = 'idle';
    const { scroll, flush } = await mountController(state);
    env.runFrames();
    state.scroller!.scrollTop = 100;
    scroll.onScroll();
    expect(state.onloadolderCalls).toBe(0);
    state.scroller!.scrollTop = 80;
    scroll.onScroll();
    expect(state.onloadolderCalls).toBe(1);
    state.olderPhase = 'requesting';
    state.loadingOlder = false;
    flush();
    state.scroller!.scrollTop = 10;
    scroll.onScroll();
    expect(state.onloadolderCalls).toBe(1);
  });

  test('salta al mensaje centrado, lo resalta y avisa si no está cargado', async () => {
    const env = frameEnvironment();
    const state = rowsWithHeights([
      messageRow('m1'), messageRow('m2'), messageRow('m3'),
    ]);
    state.scroller = fakeScroller({ scrollHeight: 1000, clientHeight: 300, scrollTop: 0 });
    const { scroll } = await mountController(state);
    env.runFrames();
    await scroll.jumpToMessage('m2');
    expect(state.scroller!.scrollTop).toBe(40);
    expect(scroll.scrollTop).toBe(40);
    expect(scroll.atBottom).toBe(false);
    expect(scroll.anchor).toEqual({ key: 'm2', offset: 60 });
    expect(scroll.highlightKey).toBe('m2');
    expect(scroll.notice).toBe('');
    await scroll.jumpToMessage('no-existe');
    expect(scroll.notice).toBe('El mensaje original no está cargado');
    expect(scroll.highlightKey).toBeNull();
  });

  test('pide la página que contiene el mensaje con onaround y salta al encontrarlo', async () => {
    const env = frameEnvironment();
    const state = rowsWithHeights([
      messageRow('m1'), messageRow('m2'), messageRow('m3'),
    ]);
    state.scroller = fakeScroller({ scrollHeight: 1000, clientHeight: 300, scrollTop: 0 });
    const seen: string[] = [];
    state.onaround = async (id) => {
      seen.push(id);
      if (id !== 'm4') return false;
      state.rows = [...state.rows, messageRow('m4')];
      state.heights = [100, 100, 100, 100];
      state.layout = layoutRows(state.heights);
      return true;
    };
    const { scroll } = await mountController(state);
    env.runFrames();
    await scroll.jumpToMessage('m4');
    expect(seen).toEqual(['m4']);
    expect(state.scroller!.scrollTop).toBe(240);
    expect(scroll.scrollTop).toBe(240);
    expect(scroll.atBottom).toBe(false);
    expect(scroll.anchor).toEqual({ key: 'm4', offset: 60 });
    expect(scroll.highlightKey).toBe('m4');
  });

  test('en Linux abre sin colocar, amplía el overscan, difiere onScroll y guarda alturas', async () => {
    clearHeights();
    rememberViewport(720, 600);
    const env = frameEnvironment();
    stubGlobal('document', {
      documentElement: {
        classList: { contains: (name: string) => name === 'platform-linux' },
        dataset: { textScale: 'normal' },
      },
    });
    const state = rowsWithHeights([
      messageRow('m1'), messageRow('m2'), messageRow('m3'),
    ]);
    state.jid = 'linux-lista@s.whatsapp.net';
    state.scroller = fakeScroller({ scrollHeight: 1000, clientHeight: 600, clientWidth: 720 });
    const { scroll } = await mountController(state);
    expect(scroll.positioned).toBe(false);
    expect(scroll.overscan).toBe(0);
    expect(scroll.viewportWidth).toBe(720);
    expect(scroll.viewportHeight).toBe(600);
    expect(state.scroller!.scrollTop).toBe(1e7);
    const stopOverscan = scroll.expandOverscanSoon();
    env.runFrames();
    expect(scroll.initialised).toBe(true);
    expect(scroll.positioned).toBe(true);
    expect(state.scroller!.scrollTop).toBe(1000);
    await Bun.sleep(10);
    expect(scroll.overscan).toBe(6);
    state.scroller!.scrollTop = 250;
    scroll.onScroll();
    expect(scroll.scrollTop).toBe(1000);
    env.runFrames();
    expect(scroll.scrollTop).toBe(250);
    expect(scroll.atBottom).toBe(false);
    scroll.measured.set('m1', 111);
    stopOverscan();
    scroll.dispose();
    const next = await mountController(state);
    expect(next.scroll.measured.get('m1')).toBe(111);
    clearHeights();
  });
});
