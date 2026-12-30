import { describe, expect, test } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { compileComponent, settle } from '../svelte-script-harness';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const CHATS_LOGIC = pathToFileURL(resolve(ROOT, 'src/scripts/chats-logic.ts')).href;
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const windowTarget = Object.assign(new EventTarget(), { __TAURI_INTERNALS__: {} });
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible',
  hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });
Object.assign(globalThis, {
  requestAnimationFrame: (callback: (time: number) => void) => { callback(0); return 0; },
});

const storeSource = `
  let state = $state({
    activeChats: [], archivedChats: [], channelChats: [], communityChats: [],
    contactResults: [], presence: {}, syncPercent: null, syncPhase: null, syncChats: 0,
    syncStalled: false, unreadTotal: 0, channelsUnreadTotal: 0, communitiesUnreadTotal: 0,
    loaded: true, archivedLoaded: true, channelsLoaded: true, communitiesLoaded: true,
    connecting: false, historyNoticeVisible: false,
  });
  const store = {
    get activeChats() { return state.activeChats; },
    get archivedChats() { return state.archivedChats; },
    get channelChats() { return state.channelChats; },
    get communityChats() { return state.communityChats; },
    get contactResults() { return state.contactResults; },
    get presence() { return state.presence; },
    get syncPercent() { return state.syncPercent; },
    get syncPhase() { return state.syncPhase; },
    get syncChats() { return state.syncChats; },
    get syncStalled() { return state.syncStalled; },
    get unreadTotal() { return state.unreadTotal; },
    get channelsUnreadTotal() { return state.channelsUnreadTotal; },
    get communitiesUnreadTotal() { return state.communitiesUnreadTotal; },
    get loaded() { return state.loaded; },
    get archivedLoaded() { return state.archivedLoaded; },
    get channelsLoaded() { return state.channelsLoaded; },
    get communitiesLoaded() { return state.communitiesLoaded; },
    get connecting() { return state.connecting; },
    get historyNoticeVisible() { return state.historyNoticeVisible; },
    findChat() { return null; }, dismissHistory() {}, dismissSyncStall() {}, relink() { return Promise.resolve(false); },
    searchContacts() { return Promise.resolve(); }, refresh() { return Promise.resolve(); },
    unarchive(jid) {
      const moved = state.archivedChats.find((chat) => chat.jid === jid);
      if (!moved) return false;
      state = { ...state, archivedChats: state.archivedChats.filter((chat) => chat.jid !== jid),
        activeChats: [...state.activeChats, { ...moved, archived: false }] };
      return true;
    },
    whenReady() { return Promise.resolve(); }, start() { return () => {}; },
  };
  export function getChatsStore() { return store; }
  export function setListStore(next) { state = { ...state, ...next }; }
`;
const storeJs = compileModule(new Bun.Transpiler({ loader: 'ts' }).transformSync(storeSource), {
  filename: 'list-store.svelte.js', generate: 'client',
}).js.code.replace(/(['"])svelte\/internal\/client\1/g, JSON.stringify(CLIENT));
const storeUrl = dataUrl(storeJs);
const storeModule = await import(storeUrl) as {
  setListStore(next: Record<string, unknown>): void;
};

const COMPONENT = dataUrl('export default function Component() {}');
const STUBS: Record<string, string> = {
  '../../scripts/smooth-wheel': dataUrl('export function smoothWheel() {}'),
  '../../scripts/rail-totals': dataUrl('export function publishRailTotal() {}'),
  '../../scripts/background-saver': dataUrl('export function startVisibleClock() { return () => {}; }'),
  '../../scripts/linux-lite': dataUrl('export const isLinux = () => false; export const perFrame = (fn) => () => {};'),
  '../../scripts/chats-logic': dataUrl(`
    export { observeVirtualViewport } from '${CHATS_LOGIC}';
    export const CHAT_OVERSCAN = 5; export const SEARCH_DEBOUNCE_MS = 150;
    export const applyChatsView = (chats) => chats;
    export const computeVirtualWindow = ({ count, rowHeight }) => ({ start: 0, end: count, totalHeight: count * rowHeight, offsetTop: 0 });
    export const formatUnread = (n) => String(n);
    export const supportsOnlinePresence = () => false;
    export const unreadTotalFor = () => 0;`),
  '../../scripts/text-scale': dataUrl(`
    export const chatRowHeight = () => 64; export const currentTextScale = () => 'normal';
    export const subscribeTextScale = () => () => {};`),
  '../../scripts/chats-store.svelte': storeUrl,
  '../../scripts/status-presence.svelte': dataUrl('export const statusPresence = { start() {} };'),
  '../../scripts/chat-actions': dataUrl('export function splitArchived(active, archived) { return { active, archived }; }'),
  '../../scripts/contact-matches': dataUrl('export function matchContacts() { return []; }'),
  '../../scripts/menu-navigation': dataUrl('export const MENU_ITEM_STATE = ""; export function menuPointerFocus() {}'),
  '../../scripts/list-motion': dataUrl('export function pillGlide() {} export function rowMotion() {}'),
  '../../scripts/new-chat-logic': dataUrl('export function shouldDismissNewChat(kind, value) { return kind === "open" ? Boolean(value) : value === "archived"; }'),
  './ChatRow.svelte': COMPONENT,
  './ArchivedPane.svelte': COMPONENT,
  './NewChatPane.svelte': COMPONENT,
  './ChatMenuHost.svelte': COMPONENT,
  './ContactResults.svelte': COMPONENT,
  './HistoryBanner.svelte': COMPONENT,
  './SyncBanner.svelte': COMPONENT,
  './DndPill.svelte': COMPONENT,
  '../ui/Icon.svelte': COMPONENT,
};

const bus = await import('../../../src/scripts/conversation-bus.ts');
const listChat = (jid: string, extra: Record<string, unknown> = {}) => ({
  jid, name: jid, kind: 'direct', last: null, unread: 0, pinned: false, archived: false,
  muted: false, favorite: false, ...extra,
});
const chat = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });

describe('3e-2 · listas reales (L2, L3, L6)', () => {
  test('ChatListPane no roba el panel activo cuando llegan datos si el activo no está en la lista', async () => {
    bus.resetConversationPanels(false);
    bus.activatePanel('left');
    storeModule.setListStore({
      activeChats: [listChat('a'), listChat('b')],
      archivedChats: [], channelChats: [], communityChats: [],
    });
    const mount = await compileComponent<Record<string, never>>(
      'src/components/whatsapp/ChatListPane.svelte',
      `({ get activeJid() { return activeJid; }, get lists() { return lists; }, selectChat })`,
      STUBS,
    );
    const mounted = mount({});
    await settle();
    windowTarget.dispatchEvent(new CustomEvent('shell-view-changed', { detail: { section: 'chats', panel: 'whatsapp' } }));
    await settle();
    const api = mounted.read() as {
      activeJid: string | null;
      selectChat(jid: string): void;
      lists: { active: { jid: string }[] };
    };
    api.selectChat('a');
    await settle();
    expect(bus.currentConversation()?.jid).toBe('a');
    // El panel activo pasa a un canal que no vive en la lista de chats.
    bus.selectConversation({ jid: 'canal@newsletter', name: 'Canal', kind: 'channel' });
    await settle();
    expect(api.activeJid).toBeNull();
    expect(bus.currentConversation()?.jid).toBe('canal@newsletter');
    // Llega un mensaje/actualización de la lista: no debe volver a abrir «a».
    storeModule.setListStore({
      activeChats: [listChat('a', { unread: 1, last: { preview: 'nuevo', from_me: false, timestamp: 10, status: null } }), listChat('b')],
    });
    await settle();
    expect(bus.currentConversation()?.jid).toBe('canal@newsletter');
    expect(bus.activePanel()).toBe('left');

    // Punto 2: los datos de un chat abierto actualizan su panel sin activarlo.
    api.selectChat('a');
    await settle();
    expect(bus.currentConversation()?.name).toBe('a');
    storeModule.setListStore({
      activeChats: [listChat('a', { name: 'Ana', archived: false }), listChat('b')],
    });
    await settle();
    expect(bus.currentConversation()).toMatchObject({ jid: 'a', name: 'Ana', kind: 'direct', archived: false });
    expect(bus.activePanel()).toBe('left');
    // Archivado: se actualiza «archived» del chat abierto.
    storeModule.setListStore({
      activeChats: [listChat('b')],
      archivedChats: [listChat('a', { name: 'Ana', archived: true }), listChat('c', { name: 'C', archived: true })],
    });
    await settle();
    expect(bus.currentConversation()).toMatchObject({ jid: 'a', name: 'Ana', archived: true });
    expect(api.activeJid).toBe('a');
    // Desarchivar desde Archivados pasa al siguiente archivado.
    windowTarget.dispatchEvent(new CustomEvent('shell-view-changed', { detail: { section: 'chats', panel: 'whatsapp' } }));
    await settle();
    bus.setChatPanelView('archived');
    await settle();
    bus.requestUnarchive('a');
    await settle();
    expect(bus.currentConversation()?.jid).toBe('c');
    expect(api.activeJid).toBe('c');
    // Si el chat abierto desaparece de la lista, se cierra la conversación.
    storeModule.setListStore({ activeChats: [], archivedChats: [] });
    await settle();
    expect(bus.currentConversation()).toBeNull();
    expect(api.activeJid).toBeNull();
    mounted.stop();
  });
});
