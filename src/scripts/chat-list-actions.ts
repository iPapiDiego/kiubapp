import type { Chat } from '../types/wa';
import { SEARCH_DEBOUNCE_MS, observeVirtualViewport, type ChatFilter } from './chats-logic';
import type { TextScale } from './text-scale';
import type { getChatsStore } from './chats-store.svelte';
import { reconcileChatSelection, resolveArchivedSelection } from './chats-selection';
import {
  onUnarchiveRequest, refreshOpenConversations, selectConversation, singlePanelOpen,
  type ChatPanelView, type ConversationOrigin,
} from './conversation-bus';

/** Estado reactivo de la lista; el componente lo crea con `$state`. */
export interface ChatListState {
  filter: ChatFilter;
  inputQuery: string;
  query: string;
  panelView: ChatPanelView;
  menuOpen: boolean;
  now: number;
  scrollTop: number;
  viewportHeight: number;
  activeJid: string | null;
  focusedJid: string | null;
  selectedContactJid: string | null;
  looseContact: { jid: string; name: string } | null;
  textScale: TextScale;
  sectionActive: boolean;
  pendingDemoOpen: boolean;
}

interface ChatListRefs {
  scroller: () => HTMLDivElement | null;
  moreButton: () => HTMLButtonElement | null;
  menuEl: () => HTMLDivElement | null;
}

interface Options {
  state: ChatListState;
  native: boolean;
  store: ReturnType<typeof getChatsStore>;
  refs: ChatListRefs;
  lists: () => { active: Chat[]; archived: Chat[] };
  visible: () => Chat[];
  focusedIndex: () => number;
  rowHeight: () => number;
  activeChat: () => Chat | null;
  contactMatches: () => Chat[];
  selectedContact: () => { jid: string; name: string } | null;
}

/** Acciones de la lista de chats: selección, menú, teclado, búsqueda y escuchas. */
export function createChatListActions(options: Options) {
  const { state, store, refs } = options;
  let restoringScroll = false;

  interface RememberedSelection {
    activeJid: string | null; selectedContactJid: string | null;
    looseContact: { jid: string; name: string } | null;
  }
  const emptyRemembered = (): RememberedSelection =>
    ({ activeJid: null, selectedContactJid: null, looseContact: null });
  /** Último chat o contacto de cada vista; solo se restaura si sigue existiendo en ella. */
  const remembered: Record<ChatPanelView, RememberedSelection> = {
    list: emptyRemembered(), archived: emptyRemembered(),
  };

  function rememberView(view: ChatPanelView = state.panelView): void {
    if (view === 'archived') {
      const archived = options.lists().archived;
      remembered.archived = {
        activeJid: state.activeJid && archived.some((chat) => chat.jid === state.activeJid) ? state.activeJid : null,
        selectedContactJid: null, looseContact: null,
      };
      return;
    }
    const active = options.lists().active;
    const activeJid = state.activeJid && active.some((chat) => chat.jid === state.activeJid) ? state.activeJid : null;
    const selectedContactJid = activeJid ? null : state.selectedContactJid;
    const looseContact = selectedContactJid && state.looseContact?.jid === selectedContactJid ? { ...state.looseContact } : null;
    remembered.list = { activeJid, selectedContactJid, looseContact };
  }

  function clearRemembered(view?: ChatPanelView): void {
    if (view) remembered[view] = emptyRemembered();
    else { remembered.list = emptyRemembered(); remembered.archived = emptyRemembered(); }
  }

  function recordScroll(): void {
    const element = refs.scroller();
    if (state.sectionActive && !restoringScroll && element?.clientHeight) state.scrollTop = element.scrollTop;
  }

  const contactSelection = (contact: { jid: string; name: string }) =>
    ({ jid: contact.jid, name: contact.name, kind: 'direct' as const });
  const selectionFor = (chat: Chat) =>
    ({ jid: chat.jid, name: chat.name, kind: chat.kind, archived: chat.archived });
  const findListChat = (jid: string): Chat | null => {
    const { active, archived } = options.lists();
    return active.find((c) => c.jid === jid) ?? archived.find((c) => c.jid === jid) ?? null;
  };

  function findContact(jid: string): { jid: string; name: string } | null {
    const match = (options.contactMatches?.() ?? []).find((chat) => chat.jid === jid);
    if (match) return { jid: match.jid, name: match.name };
    return state.looseContact?.jid === jid ? state.looseContact : null;
  }

  function resetScroll(): void {
    const element = refs.scroller();
    if (element) element.scrollTop = 0;
    state.scrollTop = 0;
  }

  function setFilter(next: ChatFilter): void {
    if (state.filter === next) return;
    state.filter = next;
    resetScroll();
  }

  function selectChat(jid: string): void {
    state.activeJid = jid;
    state.focusedJid = jid;
    state.selectedContactJid = null;
    state.pendingDemoOpen = false;
    rememberView('list');
    const chat = findListChat(jid);
    selectConversation(chat ? selectionFor(chat) : null, { origin: 'list' });
  }

  function selectContact(jid: string): void {
    state.selectedContactJid = jid;
    state.activeJid = null;
    state.pendingDemoOpen = false;
    rememberView('list');
    const contact = findContact(jid);
    if (contact) selectConversation(contactSelection(contact), { origin: 'list' });
  }

  function openArchivedChat(jid: string): void {
    state.activeJid = jid;
    state.selectedContactJid = null;
    state.focusedJid = null;
    rememberView('archived');
    const chat = options.lists().archived.find((item) => item.jid === jid) ?? null;
    if (chat) selectConversation(selectionFor(chat), { origin: 'archived' });
  }

  function applyPanelView(view: ChatPanelView): void {
    rememberView(state.panelView);
    state.menuOpen = false;
    state.panelView = view;
    const { active, archived } = options.lists();
    if (view === 'archived') {
      state.selectedContactJid = null; state.focusedJid = null; state.looseContact = null;
      const savedJid = remembered.archived.activeJid;
      const valid = savedJid && archived.some((chat) => chat.jid === savedJid) ? savedJid : null;
      state.activeJid = valid ?? resolveArchivedSelection(null, archived.map((chat) => chat.jid));
      rememberView('archived');
      const chat = state.activeJid ? archived.find((item) => item.jid === state.activeJid) ?? null : null;
      if (state.sectionActive) selectConversation(chat ? selectionFor(chat) : null, { origin: 'archived' });
      return;
    }
    state.activeJid = null; state.selectedContactJid = null;
    const saved = remembered.list;
    state.looseContact = saved.looseContact ? { ...saved.looseContact } : null;
    const savedChatJid = saved.activeJid ?? saved.selectedContactJid;
    const restoredChat = savedChatJid ? active.find((chat) => chat.jid === savedChatJid) ?? null : null;
    const restoredContact = !restoredChat && saved.selectedContactJid ? findContact(saved.selectedContactJid) : null;
    if (restoredChat) state.activeJid = restoredChat.jid;
    else if (restoredContact) state.selectedContactJid = restoredContact.jid;
    rememberView('list');
    if (!state.sectionActive) return;
    const selected = restoredChat ? selectionFor(restoredChat)
      : restoredContact ? contactSelection(restoredContact) : null;
    selectConversation(selected, { origin: 'list' });
  }

  function menuItems(): HTMLButtonElement[] {
    const menu = refs.menuEl();
    return menu ? [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')] : [];
  }

  function closeMenu(restoreFocus = false): void {
    state.menuOpen = false;
    if (restoreFocus) refs.moreButton()?.focus();
  }

  function handleMenuKey(event: KeyboardEvent): void {
    if (!state.menuOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    const items = menuItems();
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = (current + 1 + items.length) % items.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Tab') {
      // El menú vive en `body`: desde su botón, Tab sigue en la cabecera.
      closeMenu(true);
      return;
    }
    if (next >= 0) {
      event.preventDefault();
      items[next]?.focus();
    }
  }

  function focusRow(index: number): void {
    const visible = options.visible();
    if (visible.length === 0) return;
    const next = Math.min(visible.length - 1, Math.max(0, index));
    state.focusedJid = visible[next]?.jid ?? null;
    const el = refs.scroller();
    if (!el) return;
    const rowHeight = options.rowHeight();
    const top = next * rowHeight;
    const bottom = top + rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + state.viewportHeight) el.scrollTop = bottom - state.viewportHeight;
    state.scrollTop = el.scrollTop;
  }

  function handleListKey(event: KeyboardEvent): void {
    const visible = options.visible();
    if (visible.length === 0) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const focusedIndex = options.focusedIndex();
      if (event.key === 'Home') focusRow(0);
      else if (event.key === 'End') focusRow(visible.length - 1);
      else if (focusedIndex < 0) focusRow(event.key === 'ArrowDown' ? 0 : visible.length - 1);
      else focusRow(focusedIndex + (event.key === 'ArrowDown' ? 1 : -1));
      refs.scroller()?.focus({ preventScroll: true });
    } else if (event.key === 'Enter') {
      const focusedIndex = options.focusedIndex();
      if (focusedIndex < 0) return;
      event.preventDefault();
      const target = visible[focusedIndex];
      if (target) selectChat(target.jid);
    }
  }

  /** Sigue al chat abierto desde otro panel sin reabrir su conversación. */
  function followConversation(jid: string | null, origin?: ConversationOrigin): void {
    if (origin === 'channels' || origin === 'communities') return;
    if (!state.sectionActive) return;
    if (!jid) {
      state.activeJid = null;
      state.selectedContactJid = null;
      clearRemembered(state.panelView);
      return;
    }
    const { active, archived } = options.lists();
    if (archived.some((chat) => chat.jid === jid)) {
      state.panelView = 'archived'; state.activeJid = jid; state.selectedContactJid = null;
      rememberView('archived');
      return;
    }
    if (active.some((chat) => chat.jid === jid)) {
      state.panelView = 'list'; state.activeJid = jid; state.selectedContactJid = null;
      rememberView('list');
      return;
    }
    const contact = findContact(jid);
    if (contact) {
      state.panelView = 'list'; state.selectedContactJid = jid; state.activeJid = null;
      rememberView('list');
      return;
    }
    state.activeJid = null; state.selectedContactJid = null;
    clearRemembered(state.panelView);
  }

  /** Al volver a Chats, reabre solo la selección que aún existe en su vista. */
  function restoreVisibleConversation(): void {
    const { active, archived } = options.lists();
    if (state.panelView === 'archived') {
      const chat = state.activeJid ? archived.find((item) => item.jid === state.activeJid) ?? null : null;
      if (!chat) { state.activeJid = null; state.selectedContactJid = null; }
      rememberView('archived');
      selectConversation(chat ? selectionFor(chat) : null, { origin: 'archived' });
      return;
    }
    const chat = state.activeJid ? active.find((item) => item.jid === state.activeJid) ?? null : null;
    const contact = !chat && state.selectedContactJid ? findContact(state.selectedContactJid) : null;
    if (chat) {
      rememberView('list');
      selectConversation(selectionFor(chat), { origin: 'list' });
      return;
    }
    if (contact) {
      rememberView('list');
      selectConversation(contactSelection(contact), { origin: 'list' });
      return;
    }
    state.activeJid = null;
    state.selectedContactJid = null;
    rememberView('list');
    selectConversation(null, { origin: 'list' });
  }

  function refreshOpenPanels(reconcile: (jids: string[], loaded: boolean) => void): void {
    const { active, archived } = options.lists();
    const chats = [...active, ...archived];
    reconcile(chats.map((chat) => chat.jid), store.loaded);
    const meta = chats.map(selectionFor);
    const selectedContact = options.selectedContact();
    if (state.panelView === 'list' && selectedContact) {
      meta.push({ jid: selectedContact.jid, name: selectedContact.name, kind: 'direct', archived: false });
    }
    refreshOpenConversations(meta);
  }

  /** Escuchas de ventana para bloqueo, vista activa y chat abierto desde el shell. */
  function attach(): () => void {
    const stopUnarchive = onUnarchiveRequest((jid) => {
      if (!store.unarchive(jid)) return;
      if (state.panelView === 'archived' && state.activeJid === jid) {
        state.activeJid = resolveArchivedSelection(null, options.lists().archived.map((chat) => chat.jid));
        rememberView('archived');
        const next = state.activeJid ? findListChat(state.activeJid) : null;
        selectConversation(next ? selectionFor(next) : null, { origin: 'archived' });
      }
    });
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (!nextLocked) return;
      state.activeJid = null;
      state.focusedJid = null;
      state.selectedContactJid = null;
      state.looseContact = null;
      clearRemembered();
    };
    const pane = document.querySelector<HTMLElement>('#chats-pane');
    state.sectionActive = Boolean(pane && !pane.hidden);
    if (!options.native && singlePanelOpen()) state.pendingDemoOpen = true;
    const onView = (event: Event): void => {
      const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
      const wasActive = state.sectionActive;
      state.sectionActive = detail?.section === 'chats' && detail?.panel === 'whatsapp';
      if (!state.sectionActive) restoringScroll = true;
      state.pendingDemoOpen = state.sectionActive && !options.native && singlePanelOpen();
      if (state.sectionActive && !wasActive) {
        requestAnimationFrame(() => {
          const element = refs.scroller();
          if (!state.sectionActive) return;
          if (!element?.clientHeight) { restoringScroll = false; return; }
          element.scrollTop = state.scrollTop;
          state.scrollTop = element.scrollTop;
          restoringScroll = false;
        });
        restoreVisibleConversation();
      }
    };
    const onOpen = (event: Event): void => {
      const { chatJid: jid, name } = (event as CustomEvent<{ chatJid?: string; name?: string }>).detail ?? {};
      if (!jid) return;
      const { active, archived: archivedList } = options.lists();
      const archived = archivedList.find((chat) => chat.jid === jid);
      const activeChat = active.find((chat) => chat.jid === jid);
      state.pendingDemoOpen = false;
      if (!archived && !activeChat) {
        if (!name || jid.endsWith('@g.us')) return;
        state.looseContact = { jid, name };
        state.panelView = 'list';
        selectContact(jid);
        return;
      }
      if (state.menuOpen) closeMenu(false);
      state.selectedContactJid = null;
      if (archived) {
        state.panelView = 'archived'; state.activeJid = jid; state.focusedJid = null;
        rememberView('archived');
        selectConversation(selectionFor(archived), { origin: 'archived' });
      } else if (activeChat) {
        state.panelView = 'list'; state.activeJid = jid; state.focusedJid = jid;
        rememberView('list');
        selectConversation(selectionFor(activeChat), { origin: 'list' });
      }
    };
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('shell-view-changed', onView);
    window.addEventListener('shell-open-chat', onOpen);
    return () => {
      stopUnarchive();
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('shell-view-changed', onView);
      window.removeEventListener('shell-open-chat', onOpen);
    };
  }

  function syncArchivedSelection(): void {
    if (state.panelView !== 'archived') return;
    const next = resolveArchivedSelection(
      state.activeJid,
      options.lists().archived.map((chat) => chat.jid),
    );
    if (next !== state.activeJid) {
      state.activeJid = next;
      rememberView('archived');
    }
    if (state.focusedJid !== null) state.focusedJid = null;
  }

  function reconcileSelection(): void {
    const { active, archived } = options.lists();
    const next = reconcileChatSelection({
      activeJid: state.activeJid,
      focusedJid: state.focusedJid,
      existingJids: [
        ...active.map((chat) => chat.jid),
        ...archived.map((chat) => chat.jid),
      ],
      visibleJids: options.visible().map((chat) => chat.jid),
      allowAutoSelect: !options.native,
    });
    if (next.activeJid !== state.activeJid) state.activeJid = next.activeJid;
    if (next.focusedJid !== state.focusedJid) state.focusedJid = next.focusedJid;
    const activeSet = new Set(active.map((chat) => chat.jid));
    const archivedSet = new Set(archived.map((chat) => chat.jid));
    if (remembered.list.activeJid && !activeSet.has(remembered.list.activeJid)) remembered.list.activeJid = null;
    if (remembered.archived.activeJid && !archivedSet.has(remembered.archived.activeJid)) remembered.archived.activeJid = null;
  }

  function openPendingDemo(): void {
    if (!state.pendingDemoOpen || options.native || !state.sectionActive) return;
    const activeChat = options.activeChat();
    if (!activeChat) return;
    state.pendingDemoOpen = false;
    selectConversation(selectionFor(activeChat), { origin: 'list' });
  }

  function searchContacts(): void {
    const value = state.query;
    void store.searchContacts(value);
    if (value.trim()) return;
    const hadContact = state.selectedContactJid !== null;
    state.selectedContactJid = null;
    if (hadContact && state.panelView === 'list') rememberView('list');
  }

  function debounceSearch(): (() => void) | void {
    const next = state.inputQuery.trim();
    if (next === state.query) return;
    const timer = setTimeout(() => { state.query = next; resetScroll(); }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }

  function observeViewport(): (() => void) | void {
    const element = refs.scroller();
    if (!element) return;
    return observeVirtualViewport(element, () => state.scrollTop,
      (value) => { state.scrollTop = value; }, (value) => { state.viewportHeight = value; });
  }

  return {
    recordScroll,
    resetScroll,
    setFilter,
    selectChat,
    selectContact,
    openArchivedChat,
    applyPanelView,
    menuItems,
    closeMenu,
    handleMenuKey,
    handleListKey,
    followConversation,
    refreshOpenPanels,
    attach,
    syncArchivedSelection,
    reconcileSelection,
    openPendingDemo,
    searchContacts,
    debounceSearch,
    observeViewport,
  };
}
