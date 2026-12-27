import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { PaletteChatStore } from '../../src/scripts/command-palette.svelte';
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

function fakeStore(overrides: Partial<PaletteChatStore> = {}) {
  const store = {
    activeChats: [] as Chat[],
    channelChats: [] as Chat[],
    communityChats: [] as Chat[],
    archivedChats: [] as Chat[],
    ...overrides,
  };
  return store;
}

async function flushPromises(mod: CommandPaletteModules): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  mod.flushSync();
}

describe('paleta aislada de la búsqueda de contactos de la lista', () => {
  test('no llama a store.searchContacts ni toca contactResults; usa findContacts y su propio estado', async () => {
    const mod = await load();
    const listContact = chat('99', 'Lista Contacto');
    const paletteContact = chat('1', 'Paleta Contacto');
    const listCalls: string[] = [];
    const paletteCalls: string[] = [];
    const store = fakeStore({ activeChats: [chat('2', 'Ana María')] }) as ReturnType<
      typeof fakeStore
    > & {
      contactResults: Chat[];
      searchContacts(query: string): Promise<void>;
    };
    store.contactResults = [listContact];
    store.searchContacts = async (query: string) => {
      listCalls.push(query);
      store.contactResults = [];
    };
    const palette = mod.createCommandPalette({
      store,
      platform: 'macos',
      document: fakeDoc(),
      contactSearchDelayMs: 0,
      findContacts: async (query: string) => {
        paletteCalls.push(query);
        return [paletteContact];
      },
    });
    cleanups.push(() => palette.dispose());
    palette.openPalette();
    palette.setQuery('contacto');
    await flushPromises(mod);
    expect(paletteCalls).toEqual(['contacto']);
    expect(listCalls).toEqual([]);
    expect(store.contactResults).toEqual([listContact]);
    expect(palette.results.some((result) => result.title === 'Paleta Contacto')).toBe(true);
    expect(palette.results.some((result) => result.title === 'Lista Contacto')).toBe(false);
  });

  test('vacía sus contactos al cambiar la consulta, cerrar, bloquear y cambiar de cuenta', async () => {
    const mod = await load();
    let pending: Array<(chats: Chat[]) => void> = [];
    const store = fakeStore({ activeChats: [chat('2', 'Ana María')] });
    const palette = mod.createCommandPalette({
      store,
      platform: 'macos',
      document: fakeDoc(),
      contactSearchDelayMs: 0,
      findContacts: (query: string) => {
        if (query === 'inmediato') return Promise.resolve([chat('3', 'Contacto Inmediato')]);
        return new Promise<Chat[]>((resolve) => {
          pending.push(resolve);
        });
      },
    });
    cleanups.push(() => palette.dispose());

    palette.openPalette();
    palette.setQuery('inmediato');
    await flushPromises(mod);
    expect(palette.results.some((result) => result.title === 'Contacto Inmediato')).toBe(true);
    expect(palette.contacts.map((item) => item.name)).toEqual(['Contacto Inmediato']);

    palette.setQuery('pendiente');
    mod.flushSync();
    expect(palette.contacts).toEqual([]);
    expect(palette.results.some((result) => result.title === 'Contacto Inmediato')).toBe(false);
    pending = [];
    palette.setQuery('inmediato');
    await flushPromises(mod);
    expect(palette.contacts.map((item) => item.name)).toEqual(['Contacto Inmediato']);

    palette.closePalette(false);
    expect(palette.contacts).toEqual([]);
    palette.openPalette();
    palette.setQuery('inmediato');
    await flushPromises(mod);
    expect(palette.contacts.map((item) => item.name)).toEqual(['Contacto Inmediato']);
    palette.handleLock();
    expect(palette.contacts).toEqual([]);
    expect(palette.open).toBe(false);

    palette.openPalette();
    palette.setQuery('inmediato');
    await flushPromises(mod);
    palette.setQuery('pendiente');
    expect(palette.contacts).toEqual([]);
    palette.handleAccountReset();
    expect(palette.contacts).toEqual([]);
    expect(palette.open).toBe(false);
  });

  test('una respuesta tardía no repuebla contactos tras cerrar, bloquear o cambiar de cuenta', async () => {
    const mod = await load();
    let resolveLate: ((chats: Chat[]) => void) | null = null;
    const store = fakeStore();
    const palette = mod.createCommandPalette({
      store,
      platform: 'macos',
      document: fakeDoc(),
      contactSearchDelayMs: 0,
      findContacts: () =>
        new Promise<Chat[]>((resolve) => {
          resolveLate = resolve;
        }),
    });
    cleanups.push(() => palette.dispose());
    palette.openPalette();
    palette.setQuery('tarde');
    expect(resolveLate).not.toBeNull();
    palette.handleLock();
    resolveLate!([chat('4', 'Tarde')]);
    await flushPromises(mod);
    expect(palette.contacts).toEqual([]);
    palette.openPalette();
    palette.setQuery('tarde');
    resolveLate!([chat('5', 'Tarde 2')]);
    palette.handleAccountReset();
    await flushPromises(mod);
    expect(palette.contacts).toEqual([]);
  });

  test('el componente limpia contactos al bloquear y al cambiar de cuenta', () => {
    const source = readFileSync(
      new URL('../../src/components/whatsapp/command/CommandPalette.svelte', import.meta.url),
      'utf8',
    );
    expect(source).toContain('palette.handleLock()');
    expect(source).toContain('onAccountChange');
    expect(source).toContain('palette.handleAccountReset()');
  });
});
