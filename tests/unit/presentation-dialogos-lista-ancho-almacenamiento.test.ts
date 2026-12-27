/** Tarea 3-V-C: Apagar desde diálogos, ancho de la lista y tarjeta de almacenamiento. */
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { clearHeights, rememberViewport } from '../../src/scripts/conversation-heights';
import { resolveAnchoredScrollTop } from '../../src/scripts/conversation-logic';
import { layoutRows, measureRowHeights, rowKeys } from '../../src/scripts/message-list-window';
import {
  fakeScroller,
  frameEnvironment,
  loadRuntime,
  messageRow,
  mountController,
  resetMessageListTest,
  rowsWithHeights,
} from '../fixtures/message-list-harness';
import type { ConversationRow } from '../../src/scripts/conversation-rows';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

afterEach(() => {
  clearHeights();
  rememberViewport(720, 600);
  resetMessageListTest();
});

function longRow(id: string, text: string): ConversationRow {
  const row = messageRow(id);
  if (row.kind === 'message') row.message = { ...row.message, text };
  return row;
}

/** Scroller falso que recorta scrollTop al máximo real, como el navegador. */
function clampedScroller(init: {
  scrollHeight: number; clientHeight: number; clientWidth: number;
}) {
  const scroller = fakeScroller(init) as ReturnType<typeof fakeScroller> & { _top?: number };
  scroller._top = 0;
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scroller._top ?? 0,
    set: (value: number) => {
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      scroller._top = Math.min(max, Math.max(0, Number(value) || 0));
    },
  });
  return scroller;
}

describe('1 · Apagar responde dentro de un diálogo modal y Tab llega al botón', () => {
  test('la franja pasa al diálogo modal superior y vuelve a su host con popover al cerrarlo', async () => {
    const layer = await import('../../src/scripts/presentation-layer');
    type FakeParent = {
      tag: string;
      isConnected: boolean;
      append(node: unknown): void;
    };
    const makeParent = (tag: string, isConnected = true) => {
      const parent: FakeParent = {
        tag,
        isConnected,
        append(node: unknown) {
          (node as { parentElement: unknown }).parentElement = parent;
        },
      };
      return parent;
    };
    const host = makeParent('host');
    const dialog = makeParent('dialog');
    let popoverOpen = true;
    const attrs = new Map<string, string>([['popover', 'manual']]);
    const shell = {
      parentElement: host,
      isConnected: true,
      hasAttribute: (name: string) => attrs.has(name),
      removeAttribute: (name: string) => { attrs.delete(name); },
      setAttribute: (name: string, value: string) => { attrs.set(name, value); },
      matches: (selector: string) => selector === ':popover-open' && popoverOpen,
      hidePopover: () => { popoverOpen = false; },
      showPopover: () => { popoverOpen = true; },
    };
    layer.placeIndicator(shell as never, host as never, dialog as never);
    expect(shell.parentElement).toBe(dialog as never);
    expect(popoverOpen).toBe(false);
    expect(attrs.has('popover')).toBe(false);
    layer.placeIndicator(shell as never, host as never, null);
    expect(shell.parentElement).toBe(host as never);
    expect(attrs.get('popover')).toBe('manual');
    expect(popoverOpen).toBe(true);
    const indicator = read('src/components/whatsapp/presentation/PresentationIndicator.svelte');
    expect(indicator).toContain('placeIndicator');
    expect(indicator).toContain('topOpenDialog');
  });

  test('con presentación activa la paleta no consume Tab para que llegue a Apagar', async () => {
    const { loadCommandPaletteModules } = await import('../fixtures/command-palette-harness');
    const mod = await loadCommandPaletteModules();
    const attrs = new Map<string, string>([['data-presentation', 'on']]);
    const elements = new Map<string, { hidden: boolean }>([
      ['app-shell', { hidden: false }],
      ['lock-screen', { hidden: true }],
      ['storage-gate', { hidden: true }],
    ]);
    const doc = {
      documentElement: {
        dataset: { locked: 'false' },
        getAttribute: (name: string) => attrs.get(name) ?? null,
      },
      activeElement: null,
      getElementById: (id: string) => elements.get(id) ?? null,
      querySelectorAll: () => [],
    } as unknown as Document;
    const dialog = {
      open: false,
      showModal() { this.open = true; },
      close() { this.open = false; },
    };
    const palette = mod.createCommandPalette({
      store: {
        activeChats: [], channelChats: [], communityChats: [], archivedChats: [],
      },
      platform: 'macos',
      document: doc,
      getDialog: () => dialog,
      getInput: () => ({ focus() {} }),
      contactSearchDelayMs: 0,
    });
    try {
      expect(palette.openPalette()).toBe(true);
      let prevented = false;
      const handled = palette.handleKeydown({
        key: 'Tab',
        preventDefault: () => { prevented = true; },
        stopPropagation: () => {},
      });
      expect(handled).toBe(false);
      expect(prevented).toBe(false);
      expect(palette.open).toBe(true);
      expect(dialog.open).toBe(true);
      attrs.delete('data-presentation');
      expect(palette.handleKeydown({ key: 'Tab' })).toBe(true);
      expect(palette.open).toBe(false);
    } finally {
      palette.dispose();
    }
  });
});

describe('2 · La lista conserva abajo o el ancla al cambiar el ancho', () => {
  test('estando abajo sigue abajo cuando al estrecharse crecen las alturas estimadas', async () => {
    rememberViewport(800, 400);
    const env = frameEnvironment();
    const rows = [
      messageRow('m1'),
      longRow('m2', 'Un texto largo que ocupa varias líneas al estrechar el panel. '.repeat(8)),
      messageRow('m3'),
    ];
    const wide = layoutRows(measureRowHeights(rows, new Map(), 800, 1));
    const narrow = layoutRows(measureRowHeights(rows, new Map(), 380, 1));
    expect(narrow.total).toBeGreaterThan(wide.total);
    const extra = 400;
    const state = rowsWithHeights(rows, measureRowHeights(rows, new Map(), 800, 1));
    state.scroller = clampedScroller({
      scrollHeight: wide.total + extra,
      clientHeight: 400,
      clientWidth: 800,
    });
    const { scroll } = await mountController(state);
    env.runFrames();
    expect(scroll.initialised).toBe(true);
    expect(scroll.atBottom).toBe(true);
    expect(state.scroller!.scrollTop).toBe(wide.total + extra - 400);
    // Abrir al lado: cambia el ancho y el alto visible con el layout todavía viejo.
    state.scroller!.clientWidth = 380;
    state.scroller!.clientHeight = 380;
    env.observers[0]!.trigger();
    // Las alturas estimadas al nuevo ancho crecen; llega el evento de scroll sin mover el usuario.
    state.heights = measureRowHeights(rows, new Map(), 380, 1);
    state.layout = narrow;
    state.scroller!.scrollHeight = narrow.total + extra;
    scroll.onScroll();
    expect(scroll.atBottom).toBe(true);
    expect(state.scroller!.scrollTop).toBe(narrow.total + extra - 380);
    // Volver a un solo panel: se ensancha y encoge; sigue abajo.
    state.scroller!.clientWidth = 800;
    state.scroller!.clientHeight = 420;
    env.observers[0]!.trigger();
    state.heights = measureRowHeights(rows, new Map(), 800, 1);
    state.layout = wide;
    state.scroller!.scrollHeight = wide.total + extra;
    // El navegador recorta el scrollTop al máximo nuevo al encoger el contenido.
    state.scroller!.scrollTop = state.scroller!.scrollTop;
    scroll.onScroll();
    expect(scroll.atBottom).toBe(true);
    expect(state.scroller!.scrollTop).toBe(wide.total + extra - 420);
  });

  test('leyendo más arriba invalida alturas viejas, conserva el ancla y no deriva con el eco', async () => {
    rememberViewport(800, 400);
    const env = frameEnvironment();
    const rows = [
      messageRow('m1'), messageRow('m2'), messageRow('m3'), messageRow('m4'),
    ];
    const state = rowsWithHeights(rows, [100, 100, 100, 100]);
    state.scroller = clampedScroller({
      scrollHeight: 800,
      clientHeight: 400,
      clientWidth: 800,
    });
    const { scroll } = await mountController(state);
    env.runFrames();
    state.scroller!.scrollTop = 250;
    scroll.onScroll();
    expect(scroll.atBottom).toBe(false);
    expect(scroll.anchor).toEqual({ key: 'm3', offset: -50 });
    scroll.measured.set('m2', 111);
    // Cambio de ancho (abrir al lado): las alturas medidas al ancho viejo dejan de valer.
    state.scroller!.clientWidth = 400;
    env.observers[0]!.trigger();
    expect(scroll.measured.size).toBe(0);
    expect(scroll.anchor).toEqual({ key: 'm3', offset: -50 });
    // Primer layout estimado: el ancla m3 pasa a offset 280 y el scrollTop queda en 330.
    const heights1 = [120, 160, 220, 260];
    const layout1 = layoutRows(heights1);
    state.heights = heights1;
    state.layout = layout1;
    state.scroller!.scrollHeight = 400 + layout1.total;
    const target1 = resolveAnchoredScrollTop(rowKeys(rows), layout1.out, scroll.anchor!, 10000)!;
    expect(target1).toBe(330);
    state.scroller!.scrollTop = target1;
    scroll.scrollTop = target1;
    // Antes del evento de scroll, las filas se miden y el layout vuelve a cambiar.
    const heights2 = [130, 180, 300, 400];
    const layout2 = layoutRows(heights2);
    state.heights = heights2;
    state.layout = layout2;
    state.scroller!.scrollHeight = 400 + layout2.total;
    scroll.onScroll();
    expect(scroll.anchor).toEqual({ key: 'm3', offset: -50 });
    expect(resolveAnchoredScrollTop(rowKeys(rows), layout2.out, scroll.anchor!, 10000)).toBe(360);
  });

  test('el cambio de ancho reinicia las alturas de la lista guardadas al salir', async () => {
    const env = frameEnvironment();
    const state = rowsWithHeights([messageRow('m1'), messageRow('m2')]);
    state.scroller = fakeScroller({ scrollHeight: 700, clientHeight: 400, clientWidth: 800 });
    const { scroll } = await mountController(state);
    env.runFrames();
    scroll.measured.set('m1', 123);
    state.scroller!.clientWidth = 500;
    env.observers[0]!.trigger();
    expect(scroll.measured.size).toBe(0);
    clearHeights();
    expect(await loadRuntime()).toBeDefined();
  });
});

describe('3 · Almacenamiento con presentación deja libre la franja', () => {
  test('la tarjeta se centra bajo los 32 px de la franja y la pantalla sigue desplazándose', () => {
    const card = read('src/components/whatsapp/StorageGateCard.svelte');
    expect(card).toMatch(
      /:global\(html\[data-presentation='on'\]\)\s*#storage-gate\s*\{[^}]*top\s*:\s*32px/,
    );
    expect(card).toContain('overflow-y-auto');
  });
});
