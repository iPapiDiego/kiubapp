import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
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

function chat(jid: string, name: string): Chat {
  return {
    jid: `${jid}@s.whatsapp.net`,
    name,
    kind: 'direct',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  };
}

function fakeDoc(): Document {
  const elements = new Map<string, { hidden: boolean }>([
    ['app-shell', { hidden: false }],
    ['lock-screen', { hidden: true }],
    ['storage-gate', { hidden: true }],
  ]);
  return {
    documentElement: { dataset: { locked: 'false' } },
    activeElement: null,
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelectorAll: () => [],
  } as unknown as Document;
}

async function setup(chats: Chat[]) {
  const mod = await load();
  const store = {
    activeChats: chats,
    channelChats: [] as Chat[],
    communityChats: [] as Chat[],
    archivedChats: [] as Chat[],
  };
  const opened: Chat[] = [];
  const palette = mod.createCommandPalette({
    store,
    platform: 'macos',
    document: fakeDoc(),
    openChat: (target) => {
      opened.push(target);
    },
    findContacts: async () => [],
  });
  cleanups.push(() => palette.dispose());
  return { mod, store, palette, opened };
}

function keyEvent(key: string) {
  return {
    key,
    preventDefault: () => {},
    stopPropagation: () => {},
  };
}

describe('opción activa por id de resultado', () => {
  test('la selección sigue al resultado cuando un chat nuevo lo mueve y Intro abre ese chat', async () => {
    const { mod, store, palette, opened } = await setup([
      chat('1', 'Ana Uno'),
      chat('2', 'Ana Dos'),
      chat('3', 'Ana Tres'),
    ]);
    palette.openPalette();
    palette.setQuery('ana');
    mod.flushSync();
    expect(palette.results.map((result) => result.title)).toEqual([
      'Ana Uno',
      'Ana Dos',
      'Ana Tres',
    ]);
    expect(palette.activeIndex).toBe(0);
    expect(palette.activeResult?.title).toBe('Ana Uno');

    palette.handleKeydown(keyEvent('ArrowDown'));
    mod.flushSync();
    expect(palette.activeIndex).toBe(1);
    expect(palette.activeResult?.title).toBe('Ana Dos');

    store.activeChats.unshift(chat('0', 'Ana Cero'));
    palette.refreshChats();
    mod.flushSync();
    expect(palette.results.map((result) => result.title)).toEqual([
      'Ana Cero',
      'Ana Uno',
      'Ana Dos',
      'Ana Tres',
    ]);
    expect(palette.activeIndex).toBe(2);
    expect(palette.activeResult?.title).toBe('Ana Dos');

    palette.handleKeydown(keyEvent('Enter'));
    mod.flushSync();
    expect(opened.map((item) => item.name)).toEqual(['Ana Dos']);
    expect(palette.open).toBe(false);
  });

  test('sin mover la selección sigue resaltada la primera aunque cambie el orden', async () => {
    const { mod, store, palette } = await setup([chat('1', 'Ana Uno'), chat('2', 'Ana Dos')]);
    palette.openPalette();
    palette.setQuery('ana');
    mod.flushSync();
    expect(palette.activeResult?.title).toBe('Ana Uno');
    store.activeChats.unshift(chat('0', 'Ana Cero'));
    palette.refreshChats();
    mod.flushSync();
    expect(palette.activeIndex).toBe(0);
    expect(palette.activeResult?.title).toBe('Ana Cero');
  });

  test('si el resultado activo desaparece, la activa pasa a la primera', async () => {
    const { mod, store, palette } = await setup([
      chat('1', 'Ana Uno'),
      chat('2', 'Ana Dos'),
      chat('3', 'Ana Tres'),
    ]);
    palette.openPalette();
    palette.setQuery('ana');
    mod.flushSync();
    palette.handleKeydown(keyEvent('End'));
    mod.flushSync();
    expect(palette.activeResult?.title).toBe('Ana Tres');
    store.activeChats = store.activeChats.filter((item) => item.name !== 'Ana Tres');
    palette.refreshChats();
    mod.flushSync();
    expect(palette.results.map((result) => result.title)).toEqual(['Ana Uno', 'Ana Dos']);
    expect(palette.activeIndex).toBe(0);
    expect(palette.activeResult?.title).toBe('Ana Uno');
  });

  test('el clic abre el resultado pintado aunque haya cambiado de índice', async () => {
    const { mod, store, palette, opened } = await setup([
      chat('1', 'Ana Uno'),
      chat('2', 'Ana Dos'),
    ]);
    palette.openPalette();
    palette.setQuery('ana');
    mod.flushSync();
    const painted = palette.results[1]!;
    expect(painted.title).toBe('Ana Dos');
    store.activeChats.unshift(chat('0', 'Ana Cero'));
    palette.refreshChats();
    mod.flushSync();
    expect(palette.results[1]?.title).toBe('Ana Uno');
    expect(typeof (palette as unknown as { activateById?: unknown }).activateById).toBe('function');
    expect(palette.activateById(painted.id)).toBe(true);
    expect(opened.map((item) => item.name)).toEqual(['Ana Dos']);
    expect(palette.activateById('chat:no-existe@s.whatsapp.net')).toBe(false);
  });

  test('el componente usa el id del resultado para el clic y el teclado', () => {
    const source = readFileSync(
      new URL('../../src/components/whatsapp/command/CommandPalette.svelte', import.meta.url),
      'utf8',
    );
    expect(source).toContain('palette.activateById(result.id)');
    expect(source).not.toContain('palette.activate(index)');
  });
});
