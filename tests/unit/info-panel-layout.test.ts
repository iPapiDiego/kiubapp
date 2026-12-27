/** E1 · información flotante según el ancho del PANEL, sin franja verde y sin «Abrir al lado» duplicado. */
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  INFO_PANEL_FLOAT_MAX_WIDTH,
  conversationPanelWidth,
  infoPanelFloatsAtWidth,
  infoPanelFloatsFor,
} from '../../src/scripts/info-panel-layout';
import { enterOnce } from '../../src/scripts/message-motion';
import { registerBuiltinCommands } from '../../src/scripts/command-builtins';
import { listCommands } from '../../src/scripts/command-registry';

const ROOT = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const globals = globalThis as { window?: unknown };

afterEach(() => {
  delete globals.window;
});

function fakeWindow(matches: (query: string) => boolean, innerWidth = 1440) {
  return {
    innerWidth,
    matchMedia: (query: string) => ({ matches: matches(query) }),
  };
}

function fakeNode(panelWidth: number | null) {
  let frames: { transform?: string }[] = [];
  const panel = panelWidth === null
    ? null
    : { getBoundingClientRect: () => ({ width: panelWidth }), clientWidth: panelWidth };
  const node = {
    closest: (selector: string) => (selector === '[data-panel]' ? panel : null),
    animate: (keyframes: { transform?: string }[]) => { frames = keyframes; },
  };
  return { node: node as unknown as HTMLElement, frames: () => frames };
}

describe('E1 · ancho del panel para flotar la información', () => {
  test('el umbral es de panel (699.98 px), no de ventana', () => {
    expect(INFO_PANEL_FLOAT_MAX_WIDTH).toBe(699.98);
    expect(infoPanelFloatsAtWidth(383)).toBe(true);
    expect(infoPanelFloatsAtWidth(699.98)).toBe(true);
    expect(infoPanelFloatsAtWidth(700)).toBe(false);
    expect(infoPanelFloatsAtWidth(778)).toBe(false);
    expect(infoPanelFloatsAtWidth(1028)).toBe(false);
    expect(infoPanelFloatsAtWidth(Number.NaN)).toBe(false);
  });

  test('mide el [data-panel] que contiene el nodo y cae a la ventana solo si no hay medición', () => {
    const narrow = { getBoundingClientRect: () => ({ width: 365 }), clientWidth: 365 };
    const wide = { getBoundingClientRect: () => ({ width: 900 }), clientWidth: 900 };
    const node = (panel: unknown) => ({ closest: () => panel }) as unknown as Element;
    expect(conversationPanelWidth(node(narrow))).toBe(365);
    expect(infoPanelFloatsFor(node(narrow))).toBe(true);
    expect(infoPanelFloatsFor(node(wide))).toBe(false);
    globals.window = fakeWindow((query) => query === '(max-width: 699.98px)', 1440);
    expect(infoPanelFloatsFor(node(null))).toBe(true);
    globals.window = fakeWindow(() => false, 1440);
    expect(infoPanelFloatsFor(node(null))).toBe(false);
  });

  test('la entrada del panel usa el ancho del panel, no el de la ventana', () => {
    // Ventana estrecha con panel ancho: no es overlay (entrada normal de 40 px).
    globals.window = fakeWindow((query) => query === '(max-width: 1099.98px)', 900);
    const wide = fakeNode(820);
    enterOnce(wide.node, 'panel');
    expect(wide.frames()[0]?.transform).toBe('translateX(40px)');

    // Ventana ancha con panel estrecho: sí es overlay (entra desde la derecha).
    globals.window = fakeWindow(() => false, 1440);
    const narrow = fakeNode(383);
    enterOnce(narrow.node, 'panel');
    expect(narrow.frames()[0]?.transform).toBe('translateX(100%)');
  });

  test('ChatInfoPanel flota por @container del panel y ya no por @media de la ventana', () => {
    const panel = read('src/components/whatsapp/info/ChatInfoPanel.svelte');
    expect(panel).toContain('@container (max-width: 699.98px)');
    expect(panel).not.toContain('@media (max-width: 1099.98px)');
    expect(panel).toContain('data-chat-info-scroll');
    expect(panel).toContain('chat-info-close');
    for (const path of [
      'src/components/whatsapp/info/ChatInfoPanel.svelte',
      'src/components/whatsapp/info/panel-actions.ts',
      'src/scripts/message-motion.ts',
    ]) {
      expect(read(path), path).not.toContain('1099.98');
    }
  });
});

describe('E1 · sin franja verde ni fila «Activo»', () => {
  test('ConversationPane quita el borde de 3 px y la insignia, conserva aria-label y el ancla del contenedor', () => {
    const pane = read('src/components/whatsapp/conversation/ConversationPane.svelte');
    expect(pane).not.toContain("main[data-active-panel='true']");
    expect(pane).not.toMatch(/outline:\s*3px/);
    expect(pane).not.toContain('<span>Activo</span>');
    expect(pane).not.toContain('check_circle');
    expect(pane).not.toContain('h-6 items-center justify-end');
    expect(pane).toContain("', panel activo'");
    expect(pane).toContain('aria-label={twoPanels ? panelLabel : undefined}');
    expect(pane).toContain('class="chat-panel-frame relative flex h-full min-h-0 min-w-0 flex-1"');
    expect(pane).toMatch(/\.chat-panel-frame\s*\{\s*container-type:\s*inline-size;/);
    expect(pane).toContain('class="glass-main absolute inset-0 z-10 flex h-full min-h-0 min-w-0 text-on-surface"');
  });
});

describe('E1 · «Abrir al lado» no es acción de la paleta', () => {
  test('registerBuiltinCommands no registra Abrir al lado ni con un chat abierto', () => {
    const dispose = registerBuiltinCommands({
      navigate() {}, openSettingsCategory() {}, applyTheme() {}, lockApp() {}, canLock: () => false,
      openChat() {}, currentConversation: () => ({ jid: 'a', name: 'Ana', kind: 'direct' }),
      markOpenChatRead() {},
    });
    try {
      expect(listCommands().some((command) => command.id === 'action:open-beside')).toBe(false);
      expect(listCommands().some((command) => /abrir al lado/i.test(command.title))).toBe(false);
    } finally {
      dispose();
    }
  });
});
