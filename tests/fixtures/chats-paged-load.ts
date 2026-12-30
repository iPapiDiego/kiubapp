/**
 * E3-B · tienda real de chats compilada con svelte/compiler:
 * primera página inmediata, resto sin mover filas, contadores ocultos mientras
 * está incompleta, eventos a mitad que ganan a la página tardía y recargas
 * posteriores atómicas como siempre. Datos sintéticos, sin interfaz.
 */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Chat, ChatsListResult } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes-e3b-chats', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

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
type StorageHandler = (state: unknown) => void;
let storageState: unknown = { phase: 'starting' };
const storageHandlers = new Set<StorageHandler>();
mock.module(resolvePath('../../src/lib/tauri/wa-storage.ts'), () => ({
  onWaStorage: async (handler: StorageHandler) => {
    storageHandlers.add(handler);
    return () => { storageHandlers.delete(handler); };
  },
  waStorageStatus: async () => storageState,
  waStorageRetry: async () => {},
  waStorageStartOver: async () => {},
}));
function setStorageState(next: unknown): void {
  storageState = next;
  for (const handler of [...storageHandlers]) handler(next);
}

type Listener = (event: { payload: unknown }) => void;
const listeners = new Map<string, Set<Listener>>();
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: Listener) => {
    let set = listeners.get(name);
    if (!set) { set = new Set(); listeners.set(name, set); }
    set.add(fn);
    return () => set.delete(fn);
  },
}));

interface Deferred<T> { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type PageCall = { kind: keyof typeof pageScripts; archived: boolean; cursor: string | null; result: Deferred<ChatsListResult> | ChatsListResult };
const pageCalls: PageCall[] = [];
const pageScripts: Record<'chats' | 'archived' | 'channels' | 'communities', (cursor: string | null) => ChatsListResult | Promise<ChatsListResult>> = {
  chats: () => ({ chats: [], next_cursor: null }),
  archived: () => ({ chats: [], next_cursor: null }),
  channels: () => ({ chats: [], next_cursor: null }),
  communities: () => ({ chats: [], next_cursor: null }),
};
function fetchScripted(kind: keyof typeof pageScripts, archived: boolean, cursor: string | null): Promise<ChatsListResult> {
  const outcome = pageScripts[kind](cursor);
  if (outcome instanceof Promise) {
    const d = deferred<ChatsListResult>();
    pageCalls.push({ kind, archived, cursor, result: d });
    // La promesa del guion decide cuándo resolver la llamada.
    outcome.then((value) => d.resolve(value), (error) => d.reject(error));
    return d.promise;
  }
  pageCalls.push({ kind, archived, cursor, result: outcome });
  return Promise.resolve(outcome);
}

mock.module(resolvePath('../../src/scripts/chats-data.ts'), () => ({
  fetchChatsPage: (archived: boolean, cursor: string | null) =>
    fetchScripted(archived ? 'archived' : 'chats', archived, cursor),
  fetchChannelsPage: (cursor: string | null) => fetchScripted('channels', false, cursor),
  fetchCommunityChatsPage: (cursor: string | null) => fetchScripted('communities', false, cursor),
}));
mock.module(resolvePath('../../src/lib/tauri/wa.ts'), () => ({
  waChatsList: async () => ({ chats: [], next_cursor: null }),
  waLogout: async () => false,
  waStatus: async () => ({}),
}));
mock.module(resolvePath('../../src/scripts/contact-search.ts'), () => ({
  findContacts: async () => [],
}));
mock.module(resolvePath('../../src/scripts/conversation-bus.ts'), () => ({
  recordChatMerge: () => {},
}));

const { createChatsStore } = await import('../../src/scripts/chats-store.svelte.ts');
const { CHATS_PAGE_LIMIT, setInboxIncomplete, unreadTotalFor, unreadTotalOfSection } =
  await import('../../src/scripts/chats-logic.ts');

const wait = (ms = 0): Promise<void> => new Promise((done) => setTimeout(done, ms));
const flush = async (): Promise<void> => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); await wait(1); };

function chat(jid: string, overrides: Partial<Chat> = {}): Chat {
  return {
    jid, name: jid, kind: 'direct', last: null, unread: 0, pinned: false, archived: false,
    muted: false, favorite: false, ...overrides,
  };
}
const last = (timestamp: number, preview = 'hola'): Chat['last'] =>
  ({ preview, from_me: false, timestamp, status: null });
function emit(name: string, payload: unknown): void {
  for (const fn of [...(listeners.get(name) ?? [])]) fn({ payload });
}
function reset(): void {
  pageCalls.length = 0;
  listeners.clear();
  setInboxIncomplete(false);
}

await (async () => {
  reset();
  // Con el almacén sin preparar no se pide ninguna página; al llegar ready,
  // cada cubeta pide su primera página una sola vez.
  pageScripts.chats = () => ({ chats: [chat('r1', { last: last(100) })], next_cursor: null });
  const store = createChatsStore(true);
  const stop = store.start();
  await flush();
  assert.equal(pageCalls.length, 0, 'sin almacén listo no se pide ninguna página');
  assert.equal(store.activeChats.length, 0);
  setStorageState({ phase: 'ready' });
  await flush();
  assert.equal(pageCalls.filter((call) => call.kind === 'chats').length, 1, 'la página de chats se pide una sola vez');
  assert.equal(pageCalls.length, 4, 'una primera página por cubeta, sin repetir');
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['r1']);
  assert.equal(store.loaded, true);
  stop();
})();

await (async () => {
  reset();
  // Primera página al instante; la segunda completa sin mover ni duplicar.
  const page1 = deferred<ChatsListResult>();
  const page2 = deferred<ChatsListResult>();
  pageScripts.chats = (cursor) => (cursor === null ? page1.promise : cursor === 'p2' ? page2.promise : { chats: [], next_cursor: null });
  const c1 = chat('c1', { unread: 2, last: last(300) });
  const c2 = chat('c2', { unread: 3, last: last(200) });
  const c3 = chat('c3', { unread: 5, last: last(100) });
  const store = createChatsStore(true);
  const stop = store.start();
  // Los listeners de eventos se registran en microtareas.
  await flush();
  assert.equal(store.loaded, false);
  assert.equal(store.activeChats.length, 0);

  page1.resolve({ chats: [c1, c2], next_cursor: 'p2' });
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c1', 'c2']);
  assert.equal(store.loaded, false, 'la lista sigue incompleta');
  // Mientras está incompleta no se enseña una suma parcial como cifra real.
  assert.equal(unreadTotalFor(store.activeChats), 0);
  assert.equal(unreadTotalFor([c1, c2]), 0);
  assert.equal(unreadTotalOfSection([c1, c2]), 5, 'la suma real sigue disponible para uso interno');
  assert.equal(store.unreadTotal, 0);

  // La primera fila visible conserva su posición; la segunda página no la mueve.
  const firstId = store.activeChats[0]?.jid;
  const secondId = store.activeChats[1]?.jid;
  page2.resolve({ chats: [c2, c3], next_cursor: null });
  await flush();
  assert.equal(store.loaded, true);
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c1', 'c2', 'c3']);
  assert.equal(store.activeChats[0]?.jid, firstId);
  assert.equal(store.activeChats[1]?.jid, secondId);
  assert.deepEqual(store.activeChats.slice(0, 2).map((item) => item.jid), ['c1', 'c2']);
  assert.equal(unreadTotalFor(store.activeChats), 10);
  assert.equal(store.unreadTotal, 10);
  stop();
})();

await (async () => {
  reset();
  // Eventos a mitad de carga ganan a las páginas posteriores (upsert, remove y chat nuevo).
  const page1 = deferred<ChatsListResult>();
  const page2 = deferred<ChatsListResult>();
  pageScripts.chats = (cursor) => (cursor === null ? page1.promise : cursor === 'p2' ? page2.promise : { chats: [], next_cursor: null });
  const c1 = chat('c1', { last: last(300) });
  const c2Old = chat('c2', { name: 'c2-old', last: last(200) });
  const c3 = chat('c3', { last: last(100) });
  const store = createChatsStore(true);
  const stop = store.start();
  await flush();
  page1.resolve({ chats: [c1, c2Old], next_cursor: 'p2' });
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c1', 'c2']);

  // A mitad: c1 se borra, c2 cambia de nombre y llega un chat nuevo c0.
  emit('wa://chat-remove', { jid: 'c1' });
  emit('wa://chat-upsert', { chat: chat('c2', { name: 'Renombrado', last: last(500) }) });
  emit('wa://chat-upsert', { chat: chat('c0', { name: 'Nuevo', last: last(900) }) });
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c0', 'c2']);
  assert.equal(store.activeChats[1]?.name, 'Renombrado');

  // La página tardía trae versiones viejas de c2 y c1: no deben resucitar ni pisar.
  page2.resolve({
    chats: [chat('c2', { name: 'Viejo', last: last(200) }), c3, chat('c1', { name: 'Borrado viejo', last: last(300) })],
    next_cursor: null,
  });
  await flush();
  assert.equal(store.loaded, true);
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c0', 'c2', 'c3']);
  assert.equal(store.activeChats.find((item) => item.jid === 'c2')?.name, 'Renombrado');
  assert.equal(store.activeChats.find((item) => item.jid === 'c1'), undefined);
  assert.equal(unreadTotalFor(store.activeChats), 0);
  stop();
})();

await (async () => {
  reset();
  // Recarga posterior: como hoy, se conserva la lista anterior hasta tener todas las páginas.
  let phase: 'first' | 'reload' = 'first';
  const reloadPage1 = deferred<ChatsListResult>();
  const reloadPage2 = deferred<ChatsListResult>();
  pageScripts.chats = (cursor) => {
    if (phase === 'first') {
      if (cursor === null) return { chats: [chat('c1', { last: last(300), unread: 1 }), chat('c2', { last: last(200), unread: 2 })], next_cursor: null };
    } else {
      if (cursor === null) return reloadPage1.promise;
      if (cursor === 'r2') return reloadPage2.promise;
    }
    return { chats: [], next_cursor: null };
  };
  const store = createChatsStore(true);
  const stop = store.start();
  await flush();
  assert.equal(store.loaded, true);
  const before = store.activeChats;
  assert.deepEqual(before.map((item) => item.jid), ['c1', 'c2']);

  phase = 'reload';
  const refreshing = store.refresh();
  await flush();
  reloadPage1.resolve({ chats: [chat('c3', { last: last(400), unread: 4 })], next_cursor: 'r2' });
  await flush();
  // Aún no se ha pintado la página suelta de la recarga: sigue la lista anterior completa.
  assert.equal(store.activeChats, before);
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c1', 'c2']);
  assert.equal(store.unreadTotal, 3);
  reloadPage2.resolve({ chats: [chat('c4', { last: last(100), unread: 6 })], next_cursor: null });
  await refreshing;
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c3', 'c4']);
  assert.equal(store.unreadTotal, 10);
  assert.equal(CHATS_PAGE_LIMIT, 500, 'el límite de página es 500 y está en una sola constante');
  stop();
})();

await (async () => {
  reset();
  documentTarget.documentElement.dataset.waState = 'connecting';
  // La primera carga se reinicia al pasar de connecting a connected:
  // no se vacía lo pintado y ninguna fila visible desaparece.
  let phase: 'initial' | 'reconnect' = 'initial';
  const oldNext = deferred<ChatsListResult>();
  const newPage1 = deferred<ChatsListResult>();
  const newPage2 = deferred<ChatsListResult>();
  pageScripts.chats = (cursor) => {
    if (phase === 'initial') {
      if (cursor === null) {
        return { chats: [chat('c10', { unread: 2, last: last(300) }), chat('c11', { unread: 3, last: last(200) })], next_cursor: 'old2' };
      }
      return oldNext.promise;
    }
    if (cursor === null) return newPage1.promise;
    if (cursor === 'r2') return newPage2.promise;
    return { chats: [], next_cursor: null };
  };
  const store = createChatsStore(true);
  const stop = store.start();
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c10', 'c11']);
  assert.equal(store.loaded, false);
  const painted = store.activeChats.map((item) => item.jid);

  phase = 'reconnect';
  documentTarget.documentElement.dataset.waState = 'connected';
  windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), painted, 'lo pintado sigue hasta la lista completa');
  assert.equal(store.loaded, false);

  newPage1.resolve({ chats: [chat('c10', { last: last(900) }), chat('c12', { last: last(800) })], next_cursor: 'r2' });
  await flush();
  assert.deepEqual(store.activeChats.map((item) => item.jid), painted, 'las páginas nuevas no sustituyen la pintura a medias');
  newPage2.resolve({ chats: [chat('c11', { last: last(700) }), chat('c13', { last: last(600) })], next_cursor: null });
  await flush();
  assert.equal(store.loaded, true);
  assert.deepEqual(store.activeChats.map((item) => item.jid), ['c10', 'c12', 'c11', 'c13']);
  assert.equal(store.activeChats.some((item) => item.jid === 'c10'), true);
  assert.equal(store.activeChats.some((item) => item.jid === 'c11'), true);
  oldNext.resolve({ chats: [], next_cursor: null });
  await flush();
  stop();
  documentTarget.documentElement.dataset.waState = 'connected';
})();

console.log('chats paged load passed');
