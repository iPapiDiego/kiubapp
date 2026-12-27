<script lang="ts">
  import { smoothWheel } from '../../scripts/smooth-wheel';
  import { publishRailTotal } from '../../scripts/rail-totals';
  import { onMount, tick } from 'svelte';
  import { startVisibleClock } from '../../scripts/background-saver';
  import { isTauriRuntime } from '../../lib/platform';
  import type { Chat } from '../../types/wa';
  import { isLinux, perFrame } from '../../scripts/linux-lite';
  import { applyChatsView, CHAT_OVERSCAN, computeVirtualWindow, formatUnread, SEARCH_DEBOUNCE_MS,
    supportsOnlinePresence, unreadTotalFor, type ChatFilter, type ChatsViewParams,
  } from '../../scripts/chats-logic';
  import { chatRowHeight, currentTextScale, subscribeTextScale, type TextScale } from '../../scripts/text-scale';
  import { getChatsStore } from '../../scripts/chats-store.svelte';
  import { reconcileOpenPanels } from '../../scripts/list-panel-reconcile';
  import { statusPresence } from '../../scripts/status-presence.svelte';
  import { reconcileChatSelection, resolveArchivedSelection } from '../../scripts/chats-selection';
  import {
    chatPanelView, currentConversation, onChatPanelViewChange, onConversationChange,
    onUnarchiveRequest, refreshOpenConversations, selectConversation,
    setChatPanelView, singlePanelOpen, type ChatPanelView,
  } from '../../scripts/conversation-bus';
  import ChatRow from './ChatRow.svelte';
  import ArchivedPane from './ArchivedPane.svelte';
  import ChatMenuHost from './ChatMenuHost.svelte';
  import ContactResults from './ContactResults.svelte';
  import { splitArchived } from '../../scripts/chat-actions';
  import { matchContacts } from '../../scripts/contact-matches';
  import HistoryBanner from './HistoryBanner.svelte';
  import SyncBanner from './SyncBanner.svelte';
  import DndPill from './DndPill.svelte';
  import Icon from '../ui/Icon.svelte';
  import { MENU_ITEM_STATE, menuPointerFocus } from '../../scripts/menu-navigation';
  import { pillGlide, rowMotion } from '../../scripts/list-motion';

  const FILTERS: { id: ChatFilter; label: string }[] = [
    { id: 'all', label: 'Todos' }, { id: 'unread', label: 'No leídos' },
    { id: 'favorites', label: 'Favoritos' }, { id: 'groups', label: 'Grupos' },
  ];
  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface';

  const native = isTauriRuntime();
  const store = getChatsStore(native);
  let filter = $state<ChatFilter>('all');
  let inputQuery = $state('');
  let query = $state('');
  let panelView = $state<ChatPanelView>(chatPanelView());
  let menuOpen = $state(false);
  let now = $state(Math.floor(Date.now() / 1000));
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let activeJid = $state<string | null>(null);
  let focusedJid = $state<string | null>(null);
  let selectedContactJid = $state<string | null>(null);
  let scroller = $state<HTMLDivElement | null>(null);
  let searchInput = $state<HTMLInputElement | null>(null);
  let moreButton = $state<HTMLButtonElement | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);
  let textScale = $state<TextScale>(currentTextScale());
  let sectionActive = $state(true);
  let pendingDemoOpen = $state(false);

  const lists = $derived(splitArchived(store.activeChats, store.archivedChats));
  const unreadTotal = $derived(unreadTotalFor(lists.active));
  const viewParams = $derived<ChatsViewParams>({ filter, query, archived: false });
  const visible = $derived(applyChatsView(lists.active, viewParams));
  const rowHeight = $derived(chatRowHeight(textScale));
  const win = $derived(computeVirtualWindow({
    scrollTop, viewportHeight, count: visible.length, rowHeight, overscan: isLinux() ? CHAT_OVERSCAN * 2 : CHAT_OVERSCAN,
  }));
  const visibleSlice = $derived(visible.slice(win.start, win.end));
  const focusedIndex = $derived(focusedJid ? visible.findIndex((chat) => chat.jid === focusedJid) : -1);
  const activeChat = $derived(
    activeJid ? (lists.active.find((chat) => chat.jid === activeJid)
      ?? lists.archived.find((chat) => chat.jid === activeJid) ?? null) : null,
  );
  const contactMatches = $derived(
    panelView === 'list' && filter === 'all' ? matchContacts(store.contactResults, query) : [],
  );
  /** Persona sin conversación todavía, abierta desde su ficha. */
  let looseContact = $state<{ jid: string; name: string } | null>(null);
  const selectedContact = $derived(
    selectedContactJid
      ? contactMatches.find((chat) => chat.jid === selectedContactJid)
        ?? (looseContact?.jid === selectedContactJid ? looseContact : null)
      : null,
  );

  const syncScroll = perFrame(() => { if (scroller) scrollTop = scroller.scrollTop; });
  function resetScroll(): void {
    if (scroller) scroller.scrollTop = 0;
    scrollTop = 0;
  }
  function setFilter(next: ChatFilter): void {
    if (filter === next) return;
    filter = next;
    resetScroll();
  }
  const selectionFor = (chat: Chat) => ({ jid: chat.jid, name: chat.name, kind: chat.kind, archived: chat.archived });
  const findListChat = (jid: string): Chat | null => lists.active.find((c) => c.jid === jid) ?? lists.archived.find((c) => c.jid === jid) ?? null;
  function selectChat(jid: string): void {
    activeJid = jid;
    focusedJid = jid;
    selectedContactJid = null;
    pendingDemoOpen = false;
    const chat = findListChat(jid);
    selectConversation(chat ? selectionFor(chat) : null);
    scroller?.focus({ preventScroll: true });
  }
  function selectContact(jid: string): void {
    selectedContactJid = jid;
    activeJid = null;
    pendingDemoOpen = false;
    const contact = contactMatches.find((c) => c.jid === jid) ?? (looseContact?.jid === jid ? looseContact : null);
    if (contact) selectConversation({ jid: contact.jid, name: contact.name, kind: 'direct' });
  }
  function openArchivedChat(jid: string): void {
    activeJid = jid;
    selectedContactJid = null;
    focusedJid = null;
    const chat = lists.archived.find((item) => item.jid === jid) ?? null;
    if (chat) selectConversation(selectionFor(chat));
  }
  function applyPanelView(view: ChatPanelView): void {
    menuOpen = false;
    panelView = view;
    if (view !== 'archived') {
      if (activeJid && !lists.active.some((chat) => chat.jid === activeJid)) activeJid = null;
    } else {
      selectedContactJid = null; focusedJid = null;
      activeJid = resolveArchivedSelection(null, lists.archived.map((chat) => chat.jid));
    }
    const chat = activeJid ? findListChat(activeJid) : null;
    selectConversation(chat ? selectionFor(chat) : null);
  }

  function openArchived(): void {
    menuOpen = false;
    setChatPanelView('archived');
  }

  function startNewChat(): void {
    closeMenu(false); filter = 'all'; inputQuery = ''; query = ''; selectedContactJid = null; resetScroll();
    searchInput?.focus();
  }

  function menuItems(): HTMLButtonElement[] {
    return menuEl
      ? [...menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
      : [];
  }

  function closeMenu(restoreFocus = false): void {
    menuOpen = false;
    if (restoreFocus) moreButton?.focus();
  }

  async function toggleMenu(): Promise<void> {
    menuOpen = !menuOpen;
    if (!menuOpen) return;
    await tick();
    menuItems()[0]?.focus();
  }

  function handleMenuKey(event: KeyboardEvent): void {
    if (!menuOpen) return;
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
      closeMenu(false);
      return;
    }
    if (next >= 0) {
      event.preventDefault();
      items[next]?.focus();
    }
  }

  function focusRow(index: number): void {
    if (visible.length === 0) return;
    const next = Math.min(visible.length - 1, Math.max(0, index));
    focusedJid = visible[next]?.jid ?? null;
    const el = scroller;
    if (!el) return;
    const top = next * rowHeight;
    const bottom = top + rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + viewportHeight) el.scrollTop = bottom - viewportHeight;
    scrollTop = el.scrollTop;
  }

  function handleListKey(event: KeyboardEvent): void {
    if (visible.length === 0) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Home') focusRow(0);
      else if (event.key === 'End') focusRow(visible.length - 1);
      else if (focusedIndex < 0) focusRow(event.key === 'ArrowDown' ? 0 : visible.length - 1);
      else focusRow(focusedIndex + (event.key === 'ArrowDown' ? 1 : -1));
      scroller?.focus({ preventScroll: true });
    } else if (event.key === 'Enter' && focusedIndex >= 0) {
      event.preventDefault();
      const target = visible[focusedIndex];
      if (target) selectChat(target.jid);
    }
  }

  function chipClass(active: boolean): string {
    const base = 'glass-chip inline-flex shrink-0 items-center justify-center rounded-full '
      + 'px-gutter-sm max-[1050px]:px-[3px] py-gutter-xs font-label text-label-md '
      + 'transition-colors duration-state-change focus-visible:outline-2 '
      + 'focus-visible:outline-offset-2 focus-visible:outline-primary';
    return active
      ? `${base} text-on-secondary-container`
      : `${base} text-on-surface hover:bg-surface-container-lowest/85`;
  }
  $effect(() => {
    if (panelView !== 'archived') return;
    const next = resolveArchivedSelection(
      activeJid,
      lists.archived.map((chat) => chat.jid),
    );
    if (next !== activeJid) activeJid = next;
    if (focusedJid !== null) focusedJid = null;
  });

  $effect(() => {
    const next = reconcileChatSelection({
      activeJid,
      focusedJid,
      existingJids: [
        ...lists.active.map((chat) => chat.jid),
        ...lists.archived.map((chat) => chat.jid),
      ],
      visibleJids: visible.map((chat) => chat.jid),
      allowAutoSelect: !native,
    });
    if (next.activeJid !== activeJid) activeJid = next.activeJid;
    if (next.focusedJid !== focusedJid) focusedJid = next.focusedJid;
  });

  $effect(() => {
    const chats = [...lists.active, ...lists.archived];
    reconcileOpenPanels(chats.map((chat) => chat.jid), store.loaded);
    const meta = chats.map(selectionFor);
    if (panelView === 'list' && selectedContact) meta.push({ jid: selectedContact.jid, name: selectedContact.name, kind: 'direct', archived: false });
    refreshOpenConversations(meta);
  });
  $effect(() => {
    if (!pendingDemoOpen || native || !sectionActive || !activeChat) return;
    pendingDemoOpen = false;
    selectConversation(selectionFor(activeChat));
  });
  $effect(() => {
    const value = query;
    void store.searchContacts(value);
    if (!value.trim()) selectedContactJid = null;
  });
  $effect(() => {
    const next = inputQuery.trim();
    if (next === query) return;
    const timer = setTimeout(() => { query = next; resetScroll(); }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    const element = scroller;
    if (!element) return;
    viewportHeight = element.clientHeight;
    const observer = new ResizeObserver(() => { viewportHeight = element.clientHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  });
  onMount(() => {
    const stop = store.start();
    statusPresence.start();
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    const stopPanelView = onChatPanelViewChange(applyPanelView);
    // Al cambiar de panel activo, la lista sigue al chat activo sin reabrirlo.
    const stopConversation = onConversationChange(() => {
      const jid = currentConversation()?.jid ?? null;
      if (!jid) { activeJid = null; selectedContactJid = null; return; }
      const archived = lists.archived.some((chat) => chat.jid === jid);
      const active = lists.active.some((chat) => chat.jid === jid);
      if (archived) { panelView = 'archived'; activeJid = jid; selectedContactJid = null; return; }
      if (active) { panelView = 'list'; activeJid = jid; selectedContactJid = null; return; }
      if (looseContact?.jid === jid) { selectedContactJid = jid; activeJid = null; return; }
      activeJid = null; selectedContactJid = null;
    });
    const stopUnarchive = onUnarchiveRequest((jid) => {
      if (!store.unarchive(jid)) return;
      if (panelView === 'archived' && activeJid === jid) {
        activeJid = resolveArchivedSelection(null, lists.archived.map((chat) => chat.jid));
        const next = activeJid ? findListChat(activeJid) : null;
        selectConversation(next ? selectionFor(next) : null);
      }
    });
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (!nextLocked) return;
      activeJid = null;
      focusedJid = null;
      selectedContactJid = null;
      looseContact = null;
    };
    const stopTextScale = subscribeTextScale((scale) => { textScale = scale; });
    const pane = document.querySelector<HTMLElement>('#chats-pane');
    sectionActive = Boolean(pane && !pane.hidden);
    if (!native && singlePanelOpen()) pendingDemoOpen = true;
    const onView = (event: Event): void => {
      const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
      sectionActive = detail?.section === 'chats' && detail?.panel === 'whatsapp';
      pendingDemoOpen = sectionActive && !native && singlePanelOpen();
    };
    const onOpen = (event: Event): void => {
      const { chatJid: jid, name } = (event as CustomEvent<{ chatJid?: string; name?: string }>).detail ?? {};
      if (!jid) return;
      const archived = lists.archived.find((chat) => chat.jid === jid);
      const active = lists.active.find((chat) => chat.jid === jid);
      pendingDemoOpen = false;
      if (!archived && !active) {
        if (!name || jid.endsWith('@g.us')) return;
        looseContact = { jid, name };
        panelView = 'list';
        selectContact(jid);
        return;
      }
      if (menuOpen) closeMenu(false);
      selectedContactJid = null;
      if (archived) { panelView = 'archived'; activeJid = jid; focusedJid = null; selectConversation(selectionFor(archived)); }
      else if (active) { panelView = 'list'; activeJid = jid; focusedJid = jid; selectConversation(selectionFor(active)); }
    };
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('shell-view-changed', onView);
    window.addEventListener('shell-open-chat', onOpen);
    return () => {
      stop();
      stopPanelView();
      stopConversation();
      stopUnarchive();
      stopTextScale();
      stopClock();
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('shell-view-changed', onView);
      window.removeEventListener('shell-open-chat', onOpen);
    };
  });
  $effect(() => {
    publishRailTotal('chats-unread-total', unreadTotal);
    publishRailTotal('chats-archived-total', lists.archived.length);
  });
</script>

<aside
  aria-label="Lista de conversaciones"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <SyncBanner percent={store.syncPercent} />
  <DndPill />
  {#if store.historyNoticeVisible}
    <HistoryBanner
      chatJids={lists.active.filter((chat) => chat.kind !== 'channel').map((chat) => chat.jid)}
      onrelink={() => store.relink()} ondismiss={() => store.dismissHistory()} />
  {/if}
  {#if panelView === 'archived'}
    <ArchivedPane
      chats={lists.archived}
      loaded={store.archivedLoaded}
      {now}
      openJid={activeJid}
      presence={store.presence}
      onselect={openArchivedChat}
      onback={() => setChatPanelView('list')}
    />
  {:else}
    <header data-window-title class="relative flex items-center justify-between gap-gutter-sm px-gutter-xs"
      onkeydown={handleMenuKey}>
      <div class="flex min-w-0 items-center gap-gutter-sm">
        <h1 class="shrink-0 font-headline text-headline-lg text-on-surface">Chats</h1>
        {#if store.connecting}
          <span
            role="status"
            aria-live="polite"
            class="inline-flex shrink-0 items-center gap-gutter-xs font-label text-label-sm
              whitespace-nowrap text-on-surface-variant"
          >
            <span
              class="h-1.5 w-1.5 shrink-0 rounded-full bg-primary motion-safe:animate-pulse"
              aria-hidden="true"
            ></span>
            <span>Conectando…</span>
          </span>
        {/if}
        {#if unreadTotal > 0 && !store.connecting}
          <span
            data-private
            class="shrink-0 rounded-full border border-glass-specular/80
              glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label
              text-label-sm tabular-nums text-primary shadow-sm"
            >{formatUnread(unreadTotal)} nuevos</span
          >
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-gutter-xs">
        <button type="button" aria-label="Nuevo chat" title="Nuevo chat" onclick={startNewChat} class={ICON_BUTTON}>
          <Icon name="edit_square" class="h-[18px] w-[18px]" />
        </button>
        <button type="button" bind:this={moreButton} aria-label="Opciones de lista"
          title="Opciones de lista" aria-haspopup="menu" aria-expanded={menuOpen}
          onclick={() => void toggleMenu()} class={ICON_BUTTON}>
          <Icon name="more_horiz" class="h-[18px] w-[18px]" />
        </button>
      </div>
      {#if menuOpen}
        <button type="button" tabindex="-1" aria-label="Cerrar menú" class="fixed inset-0 z-20 cursor-default" onclick={() => closeMenu(false)}></button>
        <div bind:this={menuEl} use:menuPointerFocus role="menu" aria-label="Más opciones" tabindex="-1" class="glass-menu absolute right-0 top-full z-30 mt-gutter-xs flex w-52 flex-col gap-1 rounded-xl p-gutter-xs">
          <button type="button" role="menuitem" onclick={openArchived}
            class="flex items-center justify-between gap-gutter-sm rounded-lg px-gutter-md py-gutter-sm text-left font-label text-label-lg text-on-surface {MENU_ITEM_STATE}">
            <span class="flex items-center gap-gutter-sm">
              <Icon name="archive" class="h-[18px] w-[18px] text-primary" /><span>Archivados</span>
            </span>
            <span data-private class="shrink-0 px-1.5 py-0.5 font-label text-label-sm tabular-nums text-on-surface-variant">{lists.archived.length}</span>
          </button>
        </div>
      {/if}
    </header>

    <form role="search" onsubmit={(event) => event.preventDefault()}
      class="glass-field flex w-full items-center gap-gutter-xs rounded-full px-gutter-md
        py-gutter-sm transition-colors duration-state-change">
      <Icon name="search" class="h-[18px] w-[18px] text-on-surface-variant" />
      <input type="search" aria-label="Buscar o iniciar chat"
        placeholder="Buscar o iniciar chat" bind:value={inputQuery} bind:this={searchInput}
        class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none" />
    </form>

    <div
      use:pillGlide={filter}
      class="-mx-gutter-md -my-gutter-sm flex flex-nowrap snap-x snap-proximity items-center
        gap-gutter-xs max-[1050px]:gap-0.5 overflow-x-auto overflow-y-hidden px-gutter-md
        max-[1050px]:px-0 py-gutter-sm
        scroll-px-gutter-md overscroll-x-contain [scrollbar-width:none]
        [&::-webkit-scrollbar]:hidden"
      role="group"
      aria-label="Filtrar conversaciones"
    >
      {#each FILTERS as item (item.id)}
        <button type="button" aria-pressed={filter === item.id} onclick={() => setFilter(item.id)}
          class="{chipClass(filter === item.id)} snap-start">{item.label}</button>
      {/each}
    </div>

    <div use:smoothWheel bind:this={scroller} role="listbox" aria-label="Conversaciones" tabindex="0"
      aria-activedescendant={focusedIndex >= 0 ? `chat-option-${focusedIndex}` : undefined}
      onscroll={syncScroll}
      onkeydown={handleListKey}
      class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto pr-0.5 outline-none">
      {#if !store.loaded && visible.length === 0}
        <div class="motion-skeleton" role="status"><span class="sr-only">Cargando chats…</span></div>
      {:else if visible.length === 0}
        <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
          {inputQuery.trim() ? 'Sin resultados' : 'No hay conversaciones'}
        </p>
      {:else}
        <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
          <div class="absolute inset-x-0 flex flex-col"
            style={`transform: translateY(${win.offsetTop}px)`}
            use:rowMotion={{ chats: visible, start: win.start, end: win.end, rowHeight,
              context: `${filter}|${query}`, paused: store.syncPhase === 'syncing' }}>
            {#each visibleSlice as chat, index (chat.jid)}
              <div class="shrink-0" style={`height: ${rowHeight}px`} data-jid={chat.jid}>
                <ChatRow {chat} active={activeJid === chat.jid}
                  focused={focusedJid === chat.jid}
                  typing={store.presence[chat.jid]?.typing ?? false}
                  typingBy={store.presence[chat.jid]?.typing_by}
                  online={supportsOnlinePresence(chat.kind)
                    ? (store.presence[chat.jid]?.online ?? null)
                    : null} {now}
                  optionId={`chat-option-${win.start + index}`} onselect={selectChat} />
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    <ContactResults contacts={contactMatches} selectedJid={selectedContactJid} onselect={selectContact} />
  {/if}
</aside>
<ChatMenuHost />
