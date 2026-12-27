/**
 * fetchChatMetaNative real (media-data.ts) con IPC simulado: recorre todas las
 * páginas de activos y archivados con next_cursor y CHATS_PAGE_LIMIT, quita
 * repetidos por JID, reutiliza la lista completa del store sin pedir nada y
 * se detiene al bloquear.
 */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Chat, ChatsListParams, ChatsListResult } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes-chat-meta', setup(build) {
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
const wait = (ms = 0): Promise<void> => new Promise((done) => setTimeout(done, ms));

let chatsCalls: ChatsListParams[] = [];
interface StoreShape {
  loaded: boolean; archivedLoaded: boolean; channelsLoaded: boolean; communitiesLoaded: boolean;
  activeChats: Chat[]; archivedChats: Chat[]; channelChats: Chat[]; communityChats: Chat[];
}
let storeState: StoreShape = {
  loaded: false, archivedLoaded: false, channelsLoaded: false, communitiesLoaded: false,
  activeChats: [], archivedChats: [], channelChats: [], communityChats: [],
};
function resetStore(): void {
  storeState = {
    loaded: false, archivedLoaded: false, channelsLoaded: false, communitiesLoaded: false,
    activeChats: [], archivedChats: [], channelChats: [], communityChats: [],
  };
}

function chat(index: number, archived = false): Chat {
  return {
    jid: `chat-${index}@s.whatsapp.net`, name: `Contacto ${index}`, kind: 'direct', last: null,
    unread: 0, pinned: false, archived, muted: false, favorite: false,
  };
}
let pageScript: (params: ChatsListParams) => Promise<ChatsListResult> | ChatsListResult;

mock.module('@tauri-apps/api/event', () => ({
  listen: async () => () => {},
}));
mock.module(resolvePath('../../src/scripts/chats-store.svelte.ts'), () => ({
  getChatsStore: () => storeState,
}));
mock.module(resolvePath('../../src/lib/tauri/wa.ts'), () => ({
  waChatsList: async (params: ChatsListParams) => {
    chatsCalls.push(params);
    return pageScript(params);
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

// 1) 1.200 chats únicos en 3 páginas de activos (con un repetido entre páginas) y archivados vacíos.
const seenCalls: ChatsListParams[] = [];
pageScript = (params) => {
  seenCalls.push(params);
  if (params.archived) return { chats: [], next_cursor: null };
  if (params.cursor === null) {
    return { chats: Array.from({ length: 500 }, (_, i) => chat(i)), next_cursor: 'p2' };
  }
  if (params.cursor === 'p2') {
    return { chats: Array.from({ length: 500 }, (_, i) => chat(499 + i)), next_cursor: 'p3' };
  }
  if (params.cursor === 'p3') {
    return { chats: Array.from({ length: 201 }, (_, i) => chat(999 + i)), next_cursor: null };
  }
  throw new Error(`cursor inesperado: ${params.cursor}`);
};
chatsCalls = [];
const meta = await mediaData.loadChatMeta(true);
assert.equal(Object.keys(meta).length, 1200, 'se quitan los repetidos por JID y no falta ninguno');
assert.equal(meta['chat-0@s.whatsapp.net']?.name, 'Contacto 0');
assert.equal(meta['chat-1199@s.whatsapp.net']?.name, 'Contacto 1199');
const activeCalls = seenCalls.filter((p) => !p.archived);
const archivedCalls = seenCalls.filter((p) => p.archived);
assert.deepEqual(activeCalls.map((p) => [p.cursor, p.limit]), [[null, 500], ['p2', 500], ['p3', 500]]);
assert.deepEqual(archivedCalls.map((p) => [p.cursor, p.limit]), [[null, 500]]);

// 2) Si el store ya tiene la lista completa, usa sus nombres sin llamar a waChatsList.
resetStore();
storeState = {
  loaded: true, archivedLoaded: true, channelsLoaded: true, communitiesLoaded: true,
  activeChats: [chat(1)], archivedChats: [chat(2, true)],
  channelChats: [{ ...chat(3), kind: 'channel' }], communityChats: [{ ...chat(4), kind: 'group' }],
};
chatsCalls = [];
const fromStore = await mediaData.loadChatMeta(true);
assert.equal(chatsCalls.length, 0, 'no vuelve a pedir la lista si el store está completo');
assert.deepEqual(Object.keys(fromStore).sort(), [
  'chat-1@s.whatsapp.net', 'chat-2@s.whatsapp.net', 'chat-3@s.whatsapp.net', 'chat-4@s.whatsapp.net',
]);
assert.equal(fromStore['chat-3@s.whatsapp.net']?.kind, 'channel');

// 3) Bloqueo a mitad: no pide páginas siguientes y la carga se cancela.
resetStore();
const gate: { release: ((value: ChatsListResult) => void) | null } = { release: null };
const beforeCancel: ChatsListParams[] = [];
pageScript = (params) => {
  beforeCancel.push(params);
  if (params.archived) return { chats: [], next_cursor: null };
  if (params.cursor === null) return { chats: Array.from({ length: 500 }, (_, i) => chat(i)), next_cursor: 'p2' };
  return new Promise<ChatsListResult>((resolve) => { gate.release = resolve; });
};
mediaData.clearMediaCaches();
const loading = mediaData.loadChatMeta(true);
while (!gate.release) await wait();
documentTarget.documentElement.dataset.locked = 'true';
const finish = gate.release as (value: ChatsListResult) => void;
finish({ chats: [chat(500)], next_cursor: 'p3' });
const cancelled = await loading;
assert.deepEqual(cancelled, {}, 'al bloquear no se devuelve una lista parcial');
assert.equal(beforeCancel.some((p) => p.cursor === 'p3'), false, 'no se pide la página siguiente tras bloquear');
documentTarget.documentElement.dataset.locked = 'false';

console.log('chat meta pages passed');
