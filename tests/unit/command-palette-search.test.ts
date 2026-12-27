import { afterEach, describe, expect, test } from 'bun:test';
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

function fakeDoc(): Document {
  const dataset = { locked: 'false' };
  const elements = new Map<string, { hidden: boolean }>([
    ['app-shell', { hidden: false }],
    ['lock-screen', { hidden: true }],
    ['storage-gate', { hidden: true }],
  ]);
  return {
    documentElement: { dataset },
    activeElement: null,
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelectorAll: () => [],
  } as unknown as Document;
}

function register(
  mod: CommandPaletteModules,
  input: Parameters<CommandPaletteModules['registry']['registerCommand']>[0],
) {
  const dispose = mod.registry.registerCommand(input);
  cleanups.push(dispose);
  return dispose;
}

async function setup(storeOverrides: Partial<FakeStore> = {}) {
  const mod = await load();
  const store = fakeStore(storeOverrides);
  const palette = mod.createCommandPalette({
    store,
    platform: 'macos',
    document: fakeDoc(),
    contactSearchDelayMs: 0,
    findContacts: async () => [],
  });
  cleanups.push(() => palette.dispose());
  return { mod, store, palette };
}

describe('K2 · chats, secciones, ajustes y acciones sin red', () => {
  test('vacía muestra chats recientes y al escribir busca todas las listas y el registro', async () => {
    const mod = await load();
    register(mod, {
      id: 'test:theme-dark',
      title: 'Tema oscuro',
      subtitle: 'Apariencia',
      group: 'action',
      keywords: ['modo oscuro'],
      run: () => {},
    });
    register(mod, {
      id: 'test:section-gallery',
      title: 'Galería',
      group: 'section',
      keywords: ['fotos'],
      run: () => {},
    });
    register(mod, {
      id: 'test:setting-appearance',
      title: 'Apariencia',
      group: 'setting',
      run: () => {},
    });
    const { palette, store } = await setup({
      activeChats: [chat('1', 'José Pérez'), chat('2', 'Ana María')],
      channelChats: [chat('3', 'Canal de Noticias', 'channel')],
      communityChats: [chat('4', 'Comunidad Vecinal', 'group')],
      archivedChats: [chat('5', 'Viejo Amigo')],
    });
    expect(palette.openPalette()).toBe(true);
    mod.flushSync();
    expect(palette.results.map((result) => result.title)).toEqual(['José Pérez', 'Ana María']);

    palette.setQuery('jose');
    mod.flushSync();
    expect(palette.results[0]?.title).toBe('José Pérez');

    palette.setQuery('CANAL');
    mod.flushSync();
    expect(palette.results.some((result) => result.title === 'Canal de Noticias')).toBe(true);

    palette.setQuery('vecinal');
    mod.flushSync();
    expect(palette.results.some((result) => result.title === 'Comunidad Vecinal')).toBe(true);

    palette.setQuery('viejo');
    mod.flushSync();
    expect(palette.results.some((result) => result.title === 'Viejo Amigo')).toBe(true);

    palette.setQuery('oscuro');
    mod.flushSync();
    expect(palette.results.some((result) => result.command?.id === 'test:theme-dark')).toBe(true);

    palette.setQuery('GALERIA');
    mod.flushSync();
    expect(
      palette.results.some((result) => result.command?.id === 'test:section-gallery'),
    ).toBe(true);

    palette.setQuery('apariencia');
    mod.flushSync();
    expect(
      palette.results.some((result) => result.command?.id === 'test:setting-appearance'),
    ).toBe(true);
  });

  test('completa contactos con la búsqueda local sin esperar a que responda', async () => {
    const mod = await load();
    let finish: ((chats: Chat[]) => void) | null = null;
    const calls: string[] = [];
    const contact = chat('9', 'Ana Contacto');
    const store = fakeStore({ activeChats: [chat('1', 'Ana María')] });
    const palette = mod.createCommandPalette({
      store,
      platform: 'macos',
      document: fakeDoc(),
      contactSearchDelayMs: 0,
      findContacts: (query: string) => {
        calls.push(query);
        return new Promise<Chat[]>((resolve) => {
          finish = resolve;
        });
      },
    });
    cleanups.push(() => palette.dispose());
    palette.openPalette();
    palette.setQuery('ana');
    mod.flushSync();
    expect(calls).toEqual(['ana']);
    expect(palette.results.some((result) => result.title === 'Ana María')).toBe(true);
    expect(palette.results.some((result) => result.title === 'Ana Contacto')).toBe(false);
    finish!([contact]);
    await Promise.resolve();
    await Promise.resolve();
    mod.flushSync();
    expect(palette.results.some((result) => result.title === 'Ana Contacto')).toBe(true);
  });

  test('sin coincidencias la lista queda vacía', async () => {
    const { palette } = await setup({ activeChats: [chat('1', 'Ana')] });
    palette.openPalette();
    palette.setQuery('zzzz');
    expect(palette.results).toEqual([]);
  });
});
