/**
 * ChatListPane real con tienda simulada y bus real: con la lista incompleta no
 * reconcilia paneles (no cierra un chat abierto aunque otra página no lo traiga),
 * y al completar la lista sí cierra el panel de un chat realmente eliminado.
 */
import { strict as assert } from 'node:assert';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { compileComponent, settle } from './svelte-script-harness';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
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

const storeSource = `
  let state = $state({
    activeChats: [], archivedChats: [], channelChats: [], communityChats: [],
    contactResults: [], presence: {}, syncPercent: null, syncPhase: null, syncChats: 0,
    syncStalled: false, unreadTotal: 0, channelsUnreadTotal: 0, communitiesUnreadTotal: 0,
    loaded: false, archivedLoaded: true, channelsLoaded: true, communitiesLoaded: true,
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
    unarchive() { return false; }, whenReady() { return Promise.resolve(); }, start() { return () => {}; },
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
  './ChatRow.svelte': COMPONENT,
  './ArchivedPane.svelte': COMPONENT,
  './ChatMenuHost.svelte': COMPONENT,
  './ContactResults.svelte': COMPONENT,
  './HistoryBanner.svelte': COMPONENT,
  './SyncBanner.svelte': COMPONENT,
  './DndPill.svelte': COMPONENT,
  '../ui/Icon.svelte': COMPONENT,
};

const bus = await import('../../src/scripts/conversation-bus.ts');
const { resetListPanelReconcile } = await import('../../src/scripts/list-panel-reconcile.ts');
const listChat = (jid: string) => ({
  jid, name: jid, kind: 'direct', last: null, unread: 0, pinned: false, archived: false,
  muted: false, favorite: false,
});

async function mount() {
  const mount = await compileComponent<Record<string, never>>(
    'src/components/whatsapp/ChatListPane.svelte',
    `({ get activeJid() { return activeJid; }, get lists() { return lists; }, selectChat })`,
    STUBS,
  );
  const mounted = mount({});
  await settle();
  return mounted;
}

// 1) Primera página [a,b]; reinicio a mitad con [b,c] y lista completa [a,b,c]: a sigue abierto.
// Después se completa una recarga sin a: a (realmente eliminado) se cierra.
{
  resetListPanelReconcile();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  storeModule.setListStore({ activeChats: [listChat('a'), listChat('b')], loaded: false, archivedLoaded: true });
  const mounted = await mount();
  (mounted.read() as { selectChat(jid: string): void }).selectChat('a');
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'a');
  // Página parcial nueva sin a: la lista sigue incompleta y el panel NO se cierra.
  storeModule.setListStore({ activeChats: [listChat('b'), listChat('c')], loaded: false });
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'a', 'no se cierra con la lista a medias');
  // Lista completa que sí incluye a: sigue abierto.
  storeModule.setListStore({ activeChats: [listChat('a'), listChat('b'), listChat('c')], loaded: true });
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'a');
  // Lista completa posterior sin a: realmente eliminado, se cierra.
  storeModule.setListStore({ activeChats: [listChat('b'), listChat('c')], loaded: true });
  await settle();
  assert.equal(bus.currentConversation(), null, 'un chat eliminado cierra su panel al completar');
  mounted.stop();
}

// 2) Chat abierto desde una primera página que nunca llega a la lista completa: se cierra al completar.
{
  resetListPanelReconcile();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  storeModule.setListStore({ activeChats: [listChat('x'), listChat('y')], loaded: false, archivedLoaded: true });
  const mounted = await mount();
  (mounted.read() as { selectChat(jid: string): void }).selectChat('x');
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'x');
  // Reinicio con otra página parcial que ya no trae x: no se cierra todavía.
  storeModule.setListStore({ activeChats: [listChat('y'), listChat('z')], loaded: false });
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'x');
  // Lista completa sin x: se cierra.
  storeModule.setListStore({ activeChats: [listChat('y'), listChat('z')], loaded: true });
  await settle();
  assert.equal(bus.currentConversation(), null, 'x eliminado se cierra al completar');
  mounted.stop();
}

// 3) Un chat eliminado se recuerda una sola vez; si luego se abre como contacto suelto,
// varias actualizaciones de la lista no lo cierran.
{
  resetListPanelReconcile();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  storeModule.setListStore({ activeChats: [listChat('a'), listChat('b')], loaded: false, archivedLoaded: true });
  const mounted = await mount();
  (mounted.read() as { selectChat(jid: string): void }).selectChat('a');
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'a');
  // a desaparece en la lista completa: se cierra su panel y se olvida lo parcial.
  storeModule.setListStore({ activeChats: [listChat('b'), listChat('c')], loaded: true });
  await settle();
  assert.equal(bus.currentConversation(), null);
  // La misma persona se abre como contacto suelto (sin fila en la lista).
  bus.selectConversation({ jid: 'a', name: 'A', kind: 'direct' });
  await settle();
  assert.equal(bus.currentConversation()?.jid, 'a');
  for (const list of [
    [listChat('b'), listChat('c')],
    [listChat('b'), listChat('c'), listChat('d')],
    [listChat('c'), listChat('b')],
  ]) {
    storeModule.setListStore({ activeChats: list, loaded: true });
    await settle();
    assert.equal(bus.currentConversation()?.jid, 'a', 'un contacto suelto no se cierra en actualizaciones posteriores');
  }
  mounted.stop();
}

console.log('chats panes reconcile passed');
