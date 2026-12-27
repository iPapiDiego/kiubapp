/**
 * loadChatMeta dentro de un $effect real: leer el store en chatMetaFromStore no
 * suscribe el efecto a activeChats, archivedChats ni loaded; al forzar la
 * recarga, un chat nuevo o renombrado se ve con su nombre actual.
 */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { Chat, ChatsListParams } from '../../src/types/wa';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compile = (source: string, name: string): string =>
  compileModule(new Bun.Transpiler({ loader: 'ts' }).transformSync(source), {
    filename: name, generate: 'client',
  }).js.code.replace(/(['"])svelte\/internal\/client\1/g, JSON.stringify(CLIENT_URL));

const runtime = await import(dataUrl(compile(`
  export { flush as flushSync, effect_root as effectRoot, untrack } from 'svelte/internal/client';
`, 'runtime.svelte.js'))) as {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
  untrack<T>(fn: () => T): T;
};

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible',
  hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const resolvePath = (path: string) => import.meta.resolve(path);
const wait = (ms = 0): Promise<void> => new Promise((done) => setTimeout(done, ms));

const storeModule = await import(dataUrl(compile(`
  let state = $state({
    loaded: false, archivedLoaded: false, channelsLoaded: false, communitiesLoaded: false,
    activeChats: [], archivedChats: [], channelChats: [], communityChats: [],
  });
  export function getChatsStore() {
    return {
      get loaded() { return state.loaded; },
      get archivedLoaded() { return state.archivedLoaded; },
      get channelsLoaded() { return state.channelsLoaded; },
      get communitiesLoaded() { return state.communitiesLoaded; },
      get activeChats() { return state.activeChats; },
      get archivedChats() { return state.archivedChats; },
      get channelChats() { return state.channelChats; },
      get communityChats() { return state.communityChats; },
    };
  }
  export function setStore(next) { state = { ...state, ...next }; }
`, 'store.svelte.js'))) as {
  getChatsStore(): unknown;
  setStore(next: Record<string, unknown>): void;
};

const watcherModule = await import(dataUrl(compile(`
  export function watch(load) {
    let runs = 0;
    const stop = $effect.root(() => {
      $effect(() => { runs += 1; void load(); });
    });
    return { get runs() { return runs; }, stop };
  }
`, 'watcher.svelte.js'))) as {
  watch(load: () => unknown): { readonly runs: number; stop(): void };
};

function chat(index: number, name = `Contacto ${index}`): Chat {
  return {
    jid: `chat-${index}@s.whatsapp.net`, name, kind: 'direct', last: null,
    unread: 0, pinned: false, archived: false, muted: false, favorite: false,
  };
}
let chatsCalls = 0;

mock.module('svelte', () => ({ untrack: runtime.untrack }));
mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
mock.module(resolvePath('../../src/scripts/chats-store.svelte.ts'), () => ({
  getChatsStore: () => storeModule.getChatsStore(),
}));
mock.module(resolvePath('../../src/lib/tauri/wa.ts'), () => ({
  waChatsList: async (_params: ChatsListParams) => {
    chatsCalls += 1;
    return { chats: [], next_cursor: null };
  },
  waGalleryList: async () => ({ items: [], next_before: null }),
  waStarredList: async () => ({ items: [], next_before: null }),
  waStar: async () => ({}),
  waMessageThumb: async () => null,
  waMediaOpen: async () => ({ url: '' }),
  waMediaSaveAs: async () => null,
}));
mock.module(resolvePath('../../src/scripts/media-thumb-queue.ts'), () => ({
  PhotoThumbQueue: class {
    enqueue() { return Promise.resolve(null); }
    peek() { return null; }
    forget() {}
    clear() {}
    release() {}
  },
}));
mock.module(resolvePath('../../src/scripts/conversation-media.ts'), () => ({
  clearStickerCache: () => {},
  runPhotoDownload: async () => null,
}));
mock.module(resolvePath('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  mediaUi: { progress: {}, retrying: {}, viewer: null, dropped: [], dragging: false },
}));
mock.module(resolvePath('../../src/scripts/conversation-media-retry.ts'), () => ({
  markPhotoGone: () => {},
  onPhoneRequest: () => {},
  photoFailureStatus: () => null,
  photoRetryDelay: () => 0,
  recordPhotoAttempt: () => {},
}));
mock.module(resolvePath('../../src/scripts/background-saver.ts'), () => ({
  onSaverChange: () => () => {},
}));

const mediaData = await import('../../src/scripts/media-data.ts');

storeModule.setStore({
  loaded: true,
  archivedLoaded: true,
  activeChats: [chat(1)],
  archivedChats: [chat(2)],
});
const watcher = watcherModule.watch(() => mediaData.loadChatMeta(true));
runtime.flushSync();
await wait();
assert.equal(watcher.runs, 1);

// Cambiar las listas o el estado de carga no repite el efecto.
storeModule.setStore({ activeChats: [chat(1, 'Ana Renombrada'), chat(3)] });
runtime.flushSync(); await wait();
assert.equal(watcher.runs, 1, 'activeChats no vuelve a disparar el efecto');
storeModule.setStore({ archivedChats: [chat(2, 'Archivado Nuevo')] });
runtime.flushSync(); await wait();
assert.equal(watcher.runs, 1, 'archivedChats no vuelve a disparar el efecto');
storeModule.setStore({ loaded: false });
runtime.flushSync(); await wait();
assert.equal(watcher.runs, 1, 'loaded no vuelve a disparar el efecto');
watcher.stop();

// Forzar la recarga ve el nombre nuevo y el chat nuevo desde el store.
storeModule.setStore({ loaded: true, activeChats: [chat(1, 'Ana Renombrada'), chat(3, 'Chat Nuevo')] });
const reloaded = await mediaData.loadChatMeta(true);
assert.equal(reloaded['chat-1@s.whatsapp.net']?.name, 'Ana Renombrada');
assert.equal(reloaded['chat-3@s.whatsapp.net']?.name, 'Chat Nuevo');
assert.equal(reloaded['chat-2@s.whatsapp.net']?.name, 'Archivado Nuevo');
assert.equal(chatsCalls, 0, 'con el store completo no se pide la lista');

console.log('chat meta store reactivity passed');
