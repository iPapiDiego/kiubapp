import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import type { CommandPaletteDeps } from '../../src/scripts/command-palette.svelte';
import type { Chat } from '../../src/types/wa';
import {
  loadCommandPaletteModules,
  type CommandPaletteModules,
} from '../fixtures/command-palette-harness';

let modules: CommandPaletteModules | null = null;
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

async function load(): Promise<CommandPaletteModules> {
  modules ??= await loadCommandPaletteModules();
  return modules;
}

function chat(jid: string, name: string, kind: Chat['kind'] = 'direct'): Chat {
  return {
    jid: `${jid}@s.whatsapp.net`,
    name,
    kind,
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  };
}

interface FakeStore {
  activeChats: Chat[];
  channelChats: Chat[];
  communityChats: Chat[];
  archivedChats: Chat[];
}

function fakeStore(overrides: Partial<FakeStore> = {}): FakeStore {
  return {
    activeChats: [],
    channelChats: [],
    communityChats: [],
    archivedChats: [],
    ...overrides,
  };
}

function layer(id: string | undefined, visible: boolean): Element {
  const element = {
    id: id ?? '',
    hidden: !visible,
    hasAttribute: (name: string) => name === 'hidden' && !visible,
    getClientRects: () => (visible ? [{}] : []),
  };
  return element as unknown as Element;
}

function fakeDoc(options: {
  locked?: boolean;
  lockHidden?: boolean;
  gateHidden?: boolean;
  shellInert?: boolean;
  layers?: Element[];
  activeElement?: unknown;
} = {}): Document {
  const dataset = { locked: options.locked ? 'true' : 'false' };
  const elements = new Map<string, { hidden: boolean; inert?: boolean }>([
    ['app-shell', { hidden: false, inert: options.shellInert === true }],
    ['lock-screen', { hidden: options.lockHidden ?? true }],
    ['storage-gate', { hidden: options.gateHidden ?? true }],
  ]);
  return {
    documentElement: { dataset },
    activeElement: options.activeElement ?? null,
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelectorAll: () => options.layers ?? [],
  } as unknown as Document;
}

function fakeFocus(value = 'borrador sin tocar') {
  return {
    value,
    focusCalls: 0,
    focusOptions: [] as unknown[],
    isConnected: true,
    focus(options?: { preventScroll?: boolean }) {
      this.focusCalls += 1;
      this.focusOptions.push(options ?? null);
    },
  };
}

function fakeDialog() {
  return {
    open: false,
    showCalls: 0,
    closeCalls: 0,
    showModal() {
      this.showCalls += 1;
      this.open = true;
    },
    close() {
      this.closeCalls += 1;
      this.open = false;
    },
  };
}

function fakeInput() {
  return {
    focusCalls: 0,
    focusOptions: [] as unknown[],
    focus(options?: { preventScroll?: boolean }) {
      this.focusCalls += 1;
      this.focusOptions.push(options ?? null);
    },
  };
}

function keyEvent(key: string, options: Record<string, unknown> = {}) {
  const calls = { prevent: 0, stop: 0 };
  const event = {
    key,
    preventDefault: () => {
      calls.prevent += 1;
    },
    stopPropagation: () => {
      calls.stop += 1;
    },
    ...options,
  };
  return { event, calls };
}

async function setup(
  docOptions: Parameters<typeof fakeDoc>[0] = {},
  storeOverrides: Partial<FakeStore> = {},
  extraDeps: Partial<CommandPaletteDeps> = {},
) {
  const mod = await load();
  const doc = fakeDoc(docOptions);
  const store = fakeStore(storeOverrides);
  const dialog = fakeDialog();
  const input = fakeInput();
  const opened: Chat[] = [];
  const palette = mod.createCommandPalette({
    store,
    platform: 'macos',
    document: doc,
    getDialog: () => dialog,
    getInput: () => input,
    openChat: (target) => {
      opened.push(target);
    },
    contactSearchDelayMs: 0,
    ...extraDeps,
  });
  cleanups.push(() => palette.dispose());
  return { mod, doc, store, dialog, input, opened, palette };
}

function register(
  mod: CommandPaletteModules,
  input: Parameters<CommandPaletteModules['registry']['registerCommand']>[0],
) {
  const dispose = mod.registry.registerCommand(input);
  cleanups.push(dispose);
  return dispose;
}

describe('K1 · apertura y cierre con Cmd/Ctrl+K', () => {
  test('abre y cierra con el atajo nativo y consume el evento solo cuando actúa', async () => {
    const mod = await load();
    const blockedSetup = await setup({ locked: true });
    cleanups.push(mod.trigger.setPaletteToggleHandler(() => blockedSetup.palette.toggle()));

    const blocked = keyEvent('k', { metaKey: true });
    expect(mod.trigger.handlePaletteShortcut(blocked.event as never, 'macos')).toBe(false);
    expect(blockedSetup.palette.open).toBe(false);
    expect(blocked.calls.prevent).toBe(0);
    expect(blocked.calls.stop).toBe(0);
    expect(blockedSetup.dialog.showCalls).toBe(0);

    const opener = fakeFocus();
    const unlockedSetup = await setup({ activeElement: opener });
    cleanups.push(mod.trigger.setPaletteToggleHandler(() => unlockedSetup.palette.toggle()));

    const open = keyEvent('k', { metaKey: true });
    expect(mod.trigger.handlePaletteShortcut(open.event as never, 'macos')).toBe(true);
    expect(unlockedSetup.palette.open).toBe(true);
    expect(open.calls.prevent).toBe(1);
    expect(open.calls.stop).toBe(1);
    expect(unlockedSetup.dialog.open).toBe(true);
    expect(unlockedSetup.input.focusCalls).toBe(1);

    const close = keyEvent('K', { metaKey: true });
    expect(mod.trigger.handlePaletteShortcut(close.event as never, 'macos')).toBe(true);
    expect(unlockedSetup.palette.open).toBe(false);
    expect(unlockedSetup.dialog.open).toBe(false);
    expect(opener.focusCalls).toBe(1);
  });

  test('solo usa Cmd en macOS y Ctrl en Linux, sin modificadores extra', async () => {
    const mod = await load();
    const platform = 'macos';
    for (const [label, event, expected] of [
      ['cmd+k', { key: 'k', metaKey: true }, true],
      ['ctrl+k en mac', { key: 'k', ctrlKey: true }, false],
      ['cmd+ctrl+k', { key: 'k', metaKey: true, ctrlKey: true }, false],
      ['cmd+alt+k', { key: 'k', metaKey: true, altKey: true }, false],
      ['cmd+shift+k', { key: 'k', metaKey: true, shiftKey: true }, false],
      ['repetido', { key: 'k', metaKey: true, repeat: true }, false],
      ['composición', { key: 'k', metaKey: true, isComposing: true }, false],
      ['ya consumido', { key: 'k', metaKey: true, defaultPrevented: true }, false],
      ['otra tecla', { key: 'j', metaKey: true }, false],
    ] as const) {
      expect([label, mod.trigger.isPaletteShortcut(event, platform)]).toEqual([label, expected]);
    }
    expect(mod.trigger.isPaletteShortcut({ key: 'K', ctrlKey: true }, 'linux')).toBe(true);
    expect(mod.trigger.isPaletteShortcut({ key: 'k', metaKey: true }, 'linux')).toBe(false);
    expect(mod.trigger.isPaletteShortcut({ key: 'k', ctrlKey: true }, 'macos')).toBe(false);
  });

  test('no se abre con la app bloqueada, la pantalla de almacenamiento ni un diálogo abierto', async () => {
    const mod = await load();
    expect(mod.trigger.canOpenPalette(fakeDoc({ locked: true }))).toBe(false);
    expect(mod.trigger.canOpenPalette(fakeDoc({ lockHidden: false }))).toBe(false);
    expect(mod.trigger.canOpenPalette(fakeDoc({ gateHidden: false }))).toBe(false);
    expect(mod.trigger.canOpenPalette(fakeDoc({ shellInert: true }))).toBe(false);
    expect(mod.trigger.canOpenPalette(fakeDoc({ layers: [layer('delete-dialog', true)] }))).toBe(false);
    expect(mod.trigger.canOpenPalette(fakeDoc({ layers: [layer('otro', true)] }))).toBe(false);
    expect(mod.trigger.canOpenPalette(fakeDoc({ layers: [layer('oculto', false)] }))).toBe(true);
    expect(mod.trigger.canOpenPalette(fakeDoc({ layers: [layer('command-palette', true)] }))).toBe(
      true,
    );

    for (const options of [
      { locked: true },
      { lockHidden: false },
      { gateHidden: false },
      { shellInert: true },
      { layers: [layer('delete-dialog', true)] },
    ]) {
      const { palette, dialog } = await setup(options);
      expect(palette.openPalette()).toBe(false);
      expect(palette.open).toBe(false);
      expect(dialog.showCalls).toBe(0);
    }
  });

  test('sin manejador montado el atajo no se consume', async () => {
    const mod = await load();
    cleanups.push(mod.trigger.setPaletteToggleHandler(null));
    const event = keyEvent('k', { metaKey: true });
    expect(mod.trigger.handlePaletteShortcut(event.event as never, 'macos')).toBe(false);
    expect(event.calls.prevent).toBe(0);
  });
});
describe('K3 · teclado, foco y borrador', () => {
  test('flechas, Inicio, Fin, Intro, Esc y Tab con patrón combobox', async () => {
    const mod = await load();
    const runs: string[] = [];
    for (const name of ['A', 'B', 'C']) {
      register(mod, {
        id: `test:nav-${name}`,
        title: `Prueba ${name}`,
        run: () => {
          runs.push(name);
        },
      });
    }
    const opener = fakeFocus();
    const { palette, dialog } = await setup({ activeElement: opener }, { activeChats: [] });
    palette.openPalette();
    palette.setQuery('prueba');
    mod.flushSync();
    expect(palette.results).toHaveLength(3);
    expect(palette.activeIndex).toBe(0);

    const down = keyEvent('ArrowDown');
    expect(palette.handleKeydown(down.event)).toBe(true);
    expect(palette.activeIndex).toBe(1);
    expect(down.calls.prevent).toBe(1);
    expect(down.calls.stop).toBe(1);
    palette.handleKeydown(keyEvent('ArrowDown').event);
    expect(palette.activeIndex).toBe(2);
    palette.handleKeydown(keyEvent('ArrowDown').event);
    expect(palette.activeIndex).toBe(0);
    palette.handleKeydown(keyEvent('ArrowUp').event);
    expect(palette.activeIndex).toBe(2);
    palette.handleKeydown(keyEvent('Home').event);
    expect(palette.activeIndex).toBe(0);
    palette.handleKeydown(keyEvent('End').event);
    expect(palette.activeIndex).toBe(2);

    const enter = keyEvent('Enter');
    expect(palette.handleKeydown(enter.event)).toBe(true);
    expect(runs).toEqual(['C']);
    expect(palette.open).toBe(false);
    expect(dialog.open).toBe(false);
    expect(opener.focusCalls).toBe(1);
    expect(enter.calls.prevent).toBe(1);

    palette.openPalette();
    expect(opener.focusCalls).toBe(1);
    const esc = keyEvent('Escape');
    expect(palette.handleKeydown(esc.event)).toBe(true);
    expect(palette.open).toBe(false);
    expect(opener.focusCalls).toBe(2);

    palette.openPalette();
    const tab = keyEvent('Tab');
    expect(palette.handleKeydown(tab.event)).toBe(true);
    expect(palette.open).toBe(false);
    expect(opener.focusCalls).toBe(3);

    palette.openPalette();
    const unknown = keyEvent('x');
    expect(palette.handleKeydown(unknown.event)).toBe(false);
    expect(unknown.calls.prevent).toBe(0);
    expect(unknown.calls.stop).toBe(0);
  });

  test('al cerrar devuelve el foco sin tocar el borrador y ejecuta la acción después', async () => {
    const mod = await load();
    let focusAtRun = -1;
    register(mod, {
      id: 'test:focus-order',
      title: 'Orden de foco',
      run: () => {
        focusAtRun = opener.focusCalls;
      },
    });
    const opener = fakeFocus('texto del borrador');
    const { palette } = await setup({ activeElement: opener });
    palette.openPalette();
    palette.setQuery('orden');
    mod.flushSync();
    expect(palette.activate(0)).toBe(true);
    expect(palette.open).toBe(false);
    expect(opener.value).toBe('texto del borrador');
    expect(opener.focusCalls).toBe(1);
    expect(opener.focusOptions).toEqual([{ preventScroll: true }]);
    expect(focusAtRun).toBe(1);
  });

  test('activar un chat lo abre y devuelve el foco', async () => {
    const mod = await load();
    const target = chat('1', 'Ana');
    const opener = fakeFocus();
    const { palette, opened } = await setup(
      { activeElement: opener },
      { activeChats: [target] },
    );
    palette.openPalette();
    mod.flushSync();
    expect(palette.results[0]?.chat).toBe(target);
    expect(palette.activate(0)).toBe(true);
    expect(opened).toEqual([target]);
    expect(palette.open).toBe(false);
    expect(opener.focusCalls).toBe(1);
  });

  test('el registro avisa en vivo al abrir y cerrar acciones', async () => {
    const mod = await load();
    const { palette } = await setup();
    palette.openPalette();
    palette.setQuery('nueva');
    mod.flushSync();
    expect(palette.results).toEqual([]);
    const dispose = register(mod, { id: 'test:live', title: 'Nueva acción', run: () => {} });
    mod.flushSync();
    expect(palette.results.some((result) => result.command?.id === 'test:live')).toBe(true);
    dispose();
    mod.flushSync();
    expect(palette.results).toEqual([]);
  });

  test('el componente real compila y declara combobox, listbox y opciones accesibles', () => {
    const source = readFileSync(
      new URL('../../src/components/whatsapp/command/CommandPalette.svelte', import.meta.url),
      'utf8',
    );
    const result = compile(source, {
      filename: 'CommandPalette.svelte',
      generate: 'client',
    });
    expect(result.js.code.length).toBeGreaterThan(0);
    for (const needle of [
      'role="combobox"',
      'role="listbox"',
      'role="option"',
      'aria-expanded={open}',
      'aria-controls="command-palette-listbox"',
      'aria-autocomplete="list"',
      'aria-activedescendant={activeOptionId}',
      'aria-selected={index === activeIndex}',
      'aria-modal="true"',
      'onkeydown',
      'oncancel',
      "data-private={result.kind === 'chat' ? '' : undefined}>{result.title}</span",
    ]) {
      expect(source.includes(needle)).toBe(true);
    }
    expect(source.match(/data-private/g)?.length).toBe(1);
  });

  test('no choca con los atajos actuales del shell y de la app', async () => {
    const mod = await load();
    const { shortcutSection } = await import('../../src/scripts/shortcuts');
    const mac = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
    for (const key of ['1', '2', '3', '4', ',', 'k']) {
      const isPalette = mod.trigger.isPaletteShortcut({ key, ...mac }, 'macos');
      expect(isPalette).toBe(key === 'k');
      if (key !== 'k') {
        expect(shortcutSection({ key, ...mac }, 'macos')).not.toBeNull();
      } else {
        expect(shortcutSection({ key, ...mac }, 'macos')).toBeNull();
      }
    }
    for (const key of ['P', 'Z', 'S', 'F']) {
      expect(mod.trigger.isPaletteShortcut({ key, ...mac, shiftKey: true }, 'macos')).toBe(false);
      expect(mod.trigger.isPaletteShortcut({ key, ...mac, shiftKey: false }, 'macos')).toBe(false);
    }
  });
});
