<script lang="ts">
  import { smoothWheel } from '../../scripts/smooth-wheel';
  import { publishRailTotal } from '../../scripts/rail-totals';
  import { onMount, tick, untrack } from 'svelte';
  import { startVisibleClock } from '../../scripts/background-saver';
  import { isTauriRuntime } from '../../lib/platform';
  import { isLinux } from '../../scripts/linux-lite';
  import {
    applyChatsView, CHAT_OVERSCAN, computeVirtualWindow, formatUnread,
    supportsOnlinePresence, unreadTotalFor, type ChatFilter,
  } from '../../scripts/chats-logic';
  import {
    chatRowHeight, currentTextScale, subscribeTextScale, type TextScale,
  } from '../../scripts/text-scale';
  import { getChatsStore } from '../../scripts/chats-store.svelte';
  import { reconcileOpenPanels } from '../../scripts/list-panel-reconcile';
  import { statusPresence } from '../../scripts/status-presence.svelte';
  import {
    chatPanelView, onChatPanelViewChange, onConversationChange, currentConversation,
    setChatPanelView, type ChatPanelView,
  } from '../../scripts/conversation-bus';
  import { splitArchived } from '../../scripts/chat-actions';
  import { matchContacts } from '../../scripts/contact-matches';
  import { createChatListActions } from '../../scripts/chat-list-actions';
  import { shouldDismissNewChat } from '../../scripts/new-chat-logic';
  import ChatRow from './ChatRow.svelte';
  import ArchivedPane from './ArchivedPane.svelte';
  import NewChatPane from './NewChatPane.svelte';
  import ChatMenuHost from './ChatMenuHost.svelte';
  import ContactResults from './ContactResults.svelte';
  import HistoryBanner from './HistoryBanner.svelte';
  import SyncBanner from './SyncBanner.svelte';
  import DndPill from './DndPill.svelte';
  import Icon from '../ui/Icon.svelte';
  import { MENU_ITEM_STATE, menuPointerFocus } from '../../scripts/menu-navigation';
  import { listMenu } from '../../scripts/list-menu-layer';
  import { pillGlide, rowMotion } from '../../scripts/list-motion';

  const FILTERS: { id: ChatFilter; label: string }[] = [
    { id: 'all', label: 'Todos' }, { id: 'unread', label: 'No leídos' },
    { id: 'favorites', label: 'Favoritos' }, { id: 'groups', label: 'Grupos' },
  ];
  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface';

  const native = isTauriRuntime();
  const store = getChatsStore(native);
  let scroller = $state<HTMLDivElement | null>(null);
  let searchInput = $state<HTMLInputElement | null>(null);
  let moreButton = $state<HTMLButtonElement | null>(null);
  let newChatButton = $state<HTMLButtonElement | null>(null);
  let newChatOpen = $state(false);
  let menuEl = $state<HTMLDivElement | null>(null);
  const listState = $state({
    filter: 'all' as ChatFilter,
    inputQuery: '',
    query: '',
    panelView: chatPanelView() as ChatPanelView,
    menuOpen: false,
    now: Math.floor(Date.now() / 1000),
    scrollTop: 0,
    viewportHeight: 600,
    activeJid: null as string | null,
    focusedJid: null as string | null,
    selectedContactJid: null as string | null,
    looseContact: null as { jid: string; name: string } | null,
    textScale: currentTextScale() as TextScale,
    sectionActive: true,
    pendingDemoOpen: false,
  });

  const lists = $derived(splitArchived(store.activeChats, store.archivedChats));
  const unreadTotal = $derived(unreadTotalFor(lists.active));
  const filter = $derived(listState.filter);
  const visible = $derived(applyChatsView(lists.active, { filter: listState.filter, query: listState.query, archived: false }));
  const rowHeight = $derived(chatRowHeight(listState.textScale));
  const win = $derived(computeVirtualWindow({
    scrollTop: listState.scrollTop, viewportHeight: listState.viewportHeight, count: visible.length, rowHeight,
    overscan: isLinux() ? CHAT_OVERSCAN * 2 : CHAT_OVERSCAN,
  }));
  const visibleSlice = $derived(visible.slice(win.start, win.end));
  const focusedIndex = $derived(listState.focusedJid ? visible.findIndex((chat) => chat.jid === listState.focusedJid) : -1);
  const activeJid = $derived(listState.activeJid);
  const focusedJid = $derived(listState.focusedJid);
  const activeChat = $derived(
    activeJid ? (lists.active.find((chat) => chat.jid === activeJid)
      ?? lists.archived.find((chat) => chat.jid === activeJid) ?? null) : null,
  );
  const contactMatches = $derived(
    listState.panelView === 'list' && listState.filter === 'all' ? matchContacts(store.contactResults, listState.query) : [],
  );
  const selectedContact = $derived(
    listState.selectedContactJid
      ? contactMatches.find((chat) => chat.jid === listState.selectedContactJid)
        ?? (listState.looseContact?.jid === listState.selectedContactJid ? listState.looseContact : null)
      : null,
  );
  const actions = createChatListActions({
    state: listState,
    native,
    store,
    refs: {
      scroller: () => scroller,
      moreButton: () => moreButton,
      menuEl: () => menuEl,
    },
    lists: () => lists,
    visible: () => visible,
    focusedIndex: () => focusedIndex,
    rowHeight: () => rowHeight,
    activeChat: () => activeChat,
    contactMatches: () => contactMatches,
    selectedContact: () => selectedContact,
  });

  function chipClass(active: boolean): string {
    const base = 'glass-chip inline-flex shrink-0 items-center justify-center rounded-full '
      + 'px-gutter-sm max-[1050px]:px-[3px] py-gutter-xs font-label text-label-md '
      + 'transition-colors duration-state-change focus-visible:outline-2 '
      + 'focus-visible:outline-offset-2 focus-visible:outline-primary';
    return active
      ? `${base} text-on-secondary-container`
      : `${base} text-on-surface hover:bg-surface-container-lowest/85`;
  }

  async function toggleMenu(): Promise<void> {
    listState.menuOpen = !listState.menuOpen;
    if (!listState.menuOpen) return;
    await tick();
    actions.menuItems()[0]?.focus();
  }

  function selectChat(jid: string): void {
    actions.selectChat(jid);
    scroller?.focus({ preventScroll: true });
  }

  function openArchived(): void {
    listState.menuOpen = false;
    setChatPanelView('archived');
  }

  function startNewChat(): void {
    actions.closeMenu(false);
    newChatOpen = true;
  }

  function closeNewChat(): void {
    newChatOpen = false;
    void tick().then(() => newChatButton?.focus());
  }

  function openNewChat(jid: string, name: string): void {
    newChatOpen = false;
    window.dispatchEvent(new CustomEvent('shell-open-chat', { detail: { chatJid: jid, name } }));
  }

  function applyPanelView(view: ChatPanelView): void {
    if (shouldDismissNewChat('panel', view)) newChatOpen = false;
    actions.applyPanelView(view);
  }

  $effect(() => { actions.syncArchivedSelection(); });
  $effect(() => { actions.reconcileSelection(); });
  $effect(() => { actions.refreshOpenPanels(reconcileOpenPanels); });
  $effect(() => { actions.openPendingDemo(); });
  $effect(() => { actions.searchContacts(); });
  $effect(() => actions.debounceSearch());
  $effect(() => { scroller; return untrack(() => actions.observeViewport()); });
  $effect(() => {
    publishRailTotal('chats-unread-total', unreadTotal);
    publishRailTotal('chats-archived-total', lists.archived.length);
  });

  onMount(() => {
    const stop = store.start();
    statusPresence.start();
    const stopClock = startVisibleClock(() => { listState.now = Math.floor(Date.now() / 1000); });
    const stopPanelView = onChatPanelViewChange(applyPanelView);
    // Al cambiar de panel activo, la lista sigue al chat activo sin reabrirlo.
    const stopConversation = onConversationChange((_value, meta) => {
      actions.followConversation(currentConversation()?.jid ?? null, meta?.origin);
    });
    const stopTextScale = subscribeTextScale((scale) => { listState.textScale = scale; });
    const stopEvents = actions.attach();
    const dismissNewChat = (event: Event): void => {
      const jid = (event as CustomEvent<{ chatJid?: string }>).detail?.chatJid ?? '';
      if (shouldDismissNewChat('open', jid)) newChatOpen = false;
    };
    window.addEventListener('shell-open-chat', dismissNewChat);
    return () => {
      stop();
      stopPanelView();
      stopConversation();
      stopTextScale();
      stopClock();
      stopEvents();
      window.removeEventListener('shell-open-chat', dismissNewChat);
    };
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
  {#if newChatOpen}
    <NewChatPane onback={closeNewChat} onopen={openNewChat}
      demoContacts={lists.active.filter((chat) => chat.kind === 'direct').map((chat) => ({ jid: chat.jid, name: chat.name, phone: chat.jid.endsWith('@s.whatsapp.net') ? `+${chat.jid.split('@')[0]}` : '', saved: true }))} />
  {:else if listState.panelView === 'archived'}
    <ArchivedPane
      chats={lists.archived}
      loaded={store.archivedLoaded}
      now={listState.now}
      openJid={activeJid}
      presence={store.presence}
      onselect={actions.openArchivedChat}
      onback={() => setChatPanelView('list')}
    />
  {:else}
    <header data-window-title class="relative flex items-center justify-between gap-gutter-sm px-gutter-xs"
      onkeydown={actions.handleMenuKey}>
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
          <button type="button" bind:this={newChatButton} aria-label="Nuevo chat" title="Nuevo chat" onclick={startNewChat} class={ICON_BUTTON}>
          <Icon name="edit_square" class="h-[18px] w-[18px]" />
        </button>
        <button type="button" bind:this={moreButton} aria-label="Opciones de lista"
          title="Opciones de lista" aria-haspopup="menu" aria-expanded={listState.menuOpen}
          onclick={() => void toggleMenu()} class={ICON_BUTTON}>
          <Icon name="more_horiz" class="h-[18px] w-[18px]" />
        </button>
      </div>
      {#if listState.menuOpen}
        <button type="button" tabindex="-1" aria-label="Cerrar menú" class="fixed inset-0 z-20 cursor-default" onclick={() => actions.closeMenu(false)} oncontextmenu={(event) => { event.preventDefault(); actions.closeMenu(false); }}></button>
        <!-- Envoltorio fijo: listMenu saca el menú y no puede ser el borde del bloque. -->
        <div class="contents">
          <div bind:this={menuEl} use:listMenu={{ anchor: moreButton, onclose: () => actions.closeMenu(false) }} use:menuPointerFocus onkeydown={actions.handleMenuKey} role="menu" aria-label="Más opciones" tabindex="-1" class="glass-menu fixed z-30 flex w-52 flex-col gap-1 rounded-xl p-gutter-xs">
            <button type="button" role="menuitem" onclick={openArchived}
              class="flex items-center justify-between gap-gutter-sm rounded-lg px-gutter-md py-gutter-sm text-left font-label text-label-lg text-on-surface {MENU_ITEM_STATE}">
              <span class="flex items-center gap-gutter-sm">
                <Icon name="archive" class="h-[18px] w-[18px] text-primary" /><span>Archivados</span>
              </span>
              <span data-private class="shrink-0 px-1.5 py-0.5 font-label text-label-sm tabular-nums text-on-surface-variant">{lists.archived.length}</span>
            </button>
          </div>
        </div>
      {/if}
    </header>

    <form role="search" onsubmit={(event) => event.preventDefault()}
      class="glass-field flex w-full items-center gap-gutter-xs rounded-full px-gutter-md
        py-gutter-sm transition-colors duration-state-change">
      <Icon name="search" class="h-[18px] w-[18px] text-on-surface-variant" />
      <input type="search" aria-label="Buscar o iniciar chat"
        placeholder="Buscar o iniciar chat" bind:value={listState.inputQuery} bind:this={searchInput}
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
        <button type="button" aria-pressed={filter === item.id} onclick={() => actions.setFilter(item.id)}
          class="{chipClass(filter === item.id)} snap-start">{item.label}</button>
      {/each}
    </div>

    <div use:smoothWheel bind:this={scroller} role="listbox" aria-label="Conversaciones" tabindex="0"
      aria-activedescendant={focusedIndex >= 0 ? `chat-option-${focusedIndex}` : undefined}
      onscroll={actions.recordScroll}
      onkeydown={actions.handleListKey}
      class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto pr-0.5 outline-none">
      {#if !store.loaded && visible.length === 0}
        <div class="motion-skeleton" role="status"><span class="sr-only">Cargando chats…</span></div>
      {:else if visible.length === 0}
        <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
          {listState.inputQuery.trim() ? 'Sin resultados' : 'No hay conversaciones'}
        </p>
      {:else}
        <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
          <div class="absolute inset-x-0 flex flex-col"
            style={`transform: translateY(${win.offsetTop}px)`}
            use:rowMotion={{ chats: visible, start: win.start, end: win.end, rowHeight,
              context: `${filter}|${listState.query}`, paused: store.syncPhase === 'syncing' }}>
            {#each visibleSlice as chat, index (chat.jid)}
              <div class="shrink-0" style={`height: ${rowHeight}px`} data-jid={chat.jid}>
                <ChatRow {chat} active={activeJid === chat.jid}
                  focused={focusedJid === chat.jid}
                  typing={store.presence[chat.jid]?.typing ?? false}
                  typingBy={store.presence[chat.jid]?.typing_by}
                  online={supportsOnlinePresence(chat.kind)
                    ? (store.presence[chat.jid]?.online ?? null)
                    : null} now={listState.now}
                  optionId={`chat-option-${win.start + index}`} onselect={selectChat} />
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    <ContactResults contacts={contactMatches} selectedJid={listState.selectedContactJid} onselect={actions.selectContact} />
  {/if}
</aside>
<ChatMenuHost />
