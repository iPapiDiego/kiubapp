<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../lib/platform';
  import searchIcon from '../../assets/icons/search.svg?raw';
  import archiveIcon from '../../assets/icons/archive.svg?raw';
  import type { Chat } from '../../types/wa';
  import {
    applyChatsView, CHAT_OVERSCAN, CHAT_ROW_HEIGHT, computeVirtualWindow, formatUnread,
    initialsFor, normalizeSearch, SEARCH_DEBOUNCE_MS, supportsOnlinePresence, type ChatFilter,
    type ChatsViewParams,
  } from '../../scripts/chats-logic';
  import { createChatsStore } from '../../scripts/chats-store.svelte';
  import { reconcileChatSelection } from '../../scripts/chats-selection';
  import { selectConversation } from '../../scripts/conversation-bus';
  import ChatRow from './ChatRow.svelte';
  import ArchivedPane from './ArchivedPane.svelte';
  import HistoryBanner from './HistoryBanner.svelte';
  import SyncBanner from './SyncBanner.svelte';

  const FILTERS: { id: ChatFilter; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: 'unread', label: 'No leídos' },
    { id: 'favorites', label: 'Favoritos' },
    { id: 'groups', label: 'Grupos' },
  ];
  const ICON = {
    edit:
      'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 '
      + '0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
    more:
      'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 '
      + '2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
    next: 'M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
  };
  const ICON_BUTTON = 'inline-flex h-9 w-9 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface '
    + 'shadow-sm backdrop-blur-xl hover:bg-surface-container-lowest/90';

  const native = isTauriRuntime();
  const store = createChatsStore(native);
  let filter = $state<ChatFilter>('all');
  let inputQuery = $state('');
  let query = $state('');
  let panelView = $state<'list' | 'archived'>('list');
  let menuOpen = $state(false);
  let now = $state(Math.floor(Date.now() / 1000));
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let activeJid = $state<string | null>(null);
  let focusedJid = $state<string | null>(null);
  let selectedContactJid = $state<string | null>(null);
  let scroller = $state<HTMLDivElement | null>(null);

  const viewParams = $derived<ChatsViewParams>({ filter, query, archived: false });
  const visible = $derived(applyChatsView(store.activeChats, viewParams));
  const win = $derived(computeVirtualWindow({
    scrollTop, viewportHeight, count: visible.length, overscan: CHAT_OVERSCAN,
  }));
  const visibleSlice = $derived(visible.slice(win.start, win.end));
  const focusedIndex = $derived(
    focusedJid ? visible.findIndex((chat) => chat.jid === focusedJid) : -1,
  );
  const activeChat = $derived(
    activeJid
      ? store.activeChats.find((chat) => chat.jid === activeJid)
        ?? store.archivedChats.find((chat) => chat.jid === activeJid)
        ?? null
      : null,
  );
  const contactMatches = $derived.by((): Chat[] => {
    if (panelView !== 'list' || filter !== 'all' || !query.trim()) return [];
    const needle = normalizeSearch(query);
    const seen = new Set<string>();
    const out: Chat[] = [];
    for (const chat of store.contactResults) {
      if (!chat.contact_only || seen.has(chat.jid)) continue;
      if (!normalizeSearch(chat.name).includes(needle)) continue;
      seen.add(chat.jid);
      out.push(chat);
      if (out.length >= 50) break;
    }
    return out;
  });
  const selectedContact = $derived(
    selectedContactJid
      ? contactMatches.find((chat) => chat.jid === selectedContactJid) ?? null
      : null,
  );

  function resetScroll(): void {
    if (scroller) scroller.scrollTop = 0;
    scrollTop = 0;
  }

  function setFilter(next: ChatFilter): void {
    if (filter === next) return;
    filter = next;
    resetScroll();
  }

  function selectChat(jid: string): void {
    activeJid = jid;
    focusedJid = jid;
    selectedContactJid = null;
    scroller?.focus({ preventScroll: true });
  }

  function selectContact(jid: string): void {
    selectedContactJid = jid;
    activeJid = null;
  }

  function openArchivedChat(jid: string): void {
    activeJid = jid;
    selectedContactJid = null;
    focusedJid = null;
  }

  function openSection(section: string): void {
    menuOpen = false;
    panelView = 'list';
    window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section } }));
  }

  function focusRow(index: number): void {
    if (visible.length === 0) return;
    const next = Math.min(visible.length - 1, Math.max(0, index));
    focusedJid = visible[next]?.jid ?? null;
    const el = scroller;
    if (!el) return;
    const top = next * CHAT_ROW_HEIGHT;
    const bottom = top + CHAT_ROW_HEIGHT;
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
    } else if (event.key === 'Enter' && focusedIndex >= 0) {
      event.preventDefault();
      const target = visible[focusedIndex];
      if (target) selectChat(target.jid);
    }
  }

  function chipClass(active: boolean): string {
    const base = 'inline-flex shrink-0 items-center justify-center rounded-full border '
      + 'px-gutter-md py-gutter-xs font-label text-label-md backdrop-blur-md '
      + 'transition-colors duration-state-change';
    return active
      ? `${base} border-glass-specular/80 bg-secondary-container/90 `
        + 'text-on-secondary-container shadow-sm'
      : `${base} border-glass-specular/75 bg-surface-container-lowest/50 text-on-surface `
        + 'hover:bg-surface-container-lowest/85';
  }

  $effect(() => {
    const next = reconcileChatSelection({
      activeJid,
      focusedJid,
      existingJids: [
        ...store.activeChats.map((chat) => chat.jid),
        ...store.archivedChats.map((chat) => chat.jid),
      ],
      visibleJids: visible.map((chat) => chat.jid),
      allowAutoSelect: !native,
    });
    if (next.activeJid !== activeJid) activeJid = next.activeJid;
    if (next.focusedJid !== focusedJid) focusedJid = next.focusedJid;
  });

  $effect(() => {
    if (panelView === 'list' && selectedContact) {
      selectConversation({
        jid: selectedContact.jid,
        name: selectedContact.name,
        kind: 'direct',
      });
      return;
    }
    if (!activeChat) {
      selectConversation(null);
      return;
    }
    selectConversation({
      jid: activeChat.jid,
      name: activeChat.name,
      kind: activeChat.kind,
    });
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
    const clock = setInterval(() => { now = Math.floor(Date.now() / 1000); }, 60_000);
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (!nextLocked) return;
      activeJid = null;
      focusedJid = null;
      selectedContactJid = null;
    };
    window.addEventListener('shell-lock-changed', onLock);
    return () => {
      stop();
      clearInterval(clock);
      window.removeEventListener('shell-lock-changed', onLock);
    };
  });
</script>

<aside
  aria-label="Lista de conversaciones"
  class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r border-glass-specular/60
    bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
>
  <SyncBanner percent={store.syncPercent} />
  {#if store.historyNoticeVisible}
    <HistoryBanner
      onrelink={() => store.relink()}
      ondismiss={() => store.dismissHistory()}
    />
  {/if}

  {#if panelView === 'archived'}
    <ArchivedPane
      chats={store.archivedChats}
      loaded={store.archivedLoaded}
      {now}
      openJid={activeJid}
      presence={store.presence}
      onselect={openArchivedChat}
      onback={() => (panelView = 'list')}
    />
  {:else}
    <header class="relative flex items-center justify-between gap-gutter-sm px-gutter-xs"
      onkeydown={(event) => { if (event.key === 'Escape') menuOpen = false; }}>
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
        {#if store.unreadTotal > 0 && !store.connecting}
          <span
            class="shrink-0 rounded-full border border-glass-specular/80
              bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label
              text-label-sm tabular-nums text-primary shadow-sm"
            >{formatUnread(store.unreadTotal)} nuevos</span
          >
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-gutter-xs">
        <button type="button" aria-label="Nuevo chat" title="Nuevo chat" class={ICON_BUTTON}>
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.edit} /></svg>
        </button>
        <button type="button" aria-label="Opciones de lista" title="Opciones de lista"
          aria-haspopup="menu" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}
          class={ICON_BUTTON}>
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.more} /></svg>
        </button>
      </div>
      {#if menuOpen}
        <button type="button" tabindex="-1" aria-label="Cerrar menú"
          class="fixed inset-0 z-20 cursor-default" onclick={() => (menuOpen = false)}></button>
        <div role="menu" aria-label="Más opciones"
          class="absolute right-0 top-full z-30 mt-gutter-xs flex w-44 flex-col gap-1
            rounded-xl border border-glass-specular/85 bg-surface-container-lowest/85
            p-gutter-xs shadow-lg backdrop-blur-xl">
          <button type="button" role="menuitem" onclick={() => openSection('channels')}
            class="rounded-lg px-gutter-md py-gutter-sm text-left font-label text-label-lg
              text-on-surface hover:bg-surface-container-high">Canales</button>
          <button type="button" role="menuitem" onclick={() => openSection('communities')}
            class="rounded-lg px-gutter-md py-gutter-sm text-left font-label text-label-lg
              text-on-surface hover:bg-surface-container-high">Comunidades</button>
        </div>
      {/if}
    </header>

    <form role="search" onsubmit={(event) => event.preventDefault()}
      class="flex w-full items-center gap-gutter-sm rounded-full border border-glass-specular/90
        bg-surface-container-lowest/55 px-gutter-lg py-gutter-sm shadow-sm backdrop-blur-xl
        transition-colors duration-state-change focus-within:border-primary/45
        focus-within:bg-surface-container-lowest/85">
      <span
        class="inline-flex h-5 w-5 shrink-0 items-center justify-center text-on-surface-variant
          [&>svg]:h-full [&>svg]:w-full"
        aria-hidden="true">{@html searchIcon}</span>
      <input type="search" aria-label="Buscar o empezar un chat"
        placeholder="Buscar o empezar un chat" bind:value={inputQuery}
        class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface
          placeholder:text-on-surface-variant" />
    </form>

    <div class="flex flex-nowrap items-center gap-gutter-xs overflow-hidden" role="group"
      aria-label="Filtrar conversaciones">
      {#each FILTERS as item (item.id)}
        <button type="button" aria-pressed={filter === item.id} onclick={() => setFilter(item.id)}
          class={chipClass(filter === item.id)}>{item.label}</button>
      {/each}
    </div>

    {#if store.archivedChats.length > 0}
      <button type="button" onclick={() => (panelView = 'archived')}
        class="flex w-full shrink-0 items-center gap-gutter-md rounded-lg border
          border-transparent p-gutter-md text-left transition-colors duration-state-change
          hover:border-glass-specular/70 hover:bg-surface-container-lowest/50">
        <span
          class="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full
            border-2 border-glass-specular/90 bg-surface-container-lowest/70 text-on-surface
            shadow-sm [&>svg]:h-5 [&>svg]:w-5"
          aria-hidden="true">{@html archiveIcon}</span>
        <span class="flex min-w-0 flex-1 items-baseline justify-between gap-gutter-sm">
          <span class="truncate font-title text-title-md text-on-surface">Archivados</span>
          <span class="shrink-0 font-label text-label-sm tabular-nums text-on-surface-variant">
            {store.archivedChats.length}
          </span>
        </span>
        <svg class="h-4 w-4 shrink-0 text-on-surface-variant" viewBox="0 0 24 24"
          fill="currentColor" aria-hidden="true">
          <path d={ICON.next} /></svg>
      </button>
    {/if}

    <div bind:this={scroller} role="listbox" aria-label="Conversaciones" tabindex="0"
      aria-activedescendant={focusedIndex >= 0 ? `chat-option-${focusedIndex}` : undefined}
      onscroll={() => { if (scroller) scrollTop = scroller.scrollTop; }}
      onkeydown={handleListKey}
      class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto pr-0.5 focus-visible:outline-primary">
      {#if !store.loaded && visible.length === 0}
        <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
          Cargando chats…
        </p>
      {:else if visible.length === 0}
        <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
          {inputQuery.trim() ? 'Sin resultados' : 'No hay conversaciones'}
        </p>
      {:else}
        <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
          <div class="absolute inset-x-0 flex flex-col"
            style={`transform: translateY(${win.offsetTop}px)`}>
            {#each visibleSlice as chat, index (chat.jid)}
              <div class="shrink-0 pb-gutter-xs" style={`height: ${CHAT_ROW_HEIGHT}px`}>
                <ChatRow {chat} active={activeJid === chat.jid}
                  focused={focusedJid === chat.jid}
                  typing={store.presence[chat.jid]?.typing ?? false}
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

    {#if contactMatches.length > 0}
      <section
        aria-label="Contactos"
        class="flex max-h-56 shrink-0 flex-col gap-gutter-xs overflow-hidden border-t
          border-glass-specular/60 pt-gutter-sm"
      >
        <h2 class="px-gutter-xs font-label text-label-sm text-on-surface-variant">Contactos</h2>
        <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
          {#each contactMatches as contact (contact.jid)}
            <button
              type="button"
              onclick={() => selectContact(contact.jid)}
              class="flex w-full items-center gap-gutter-md rounded-lg border p-gutter-sm text-left
                transition-colors duration-state-change
                {selectedContactJid === contact.jid
                  ? 'border-glass-specular bg-surface-container-lowest/70 shadow-md'
                  : 'border-transparent hover:border-glass-specular/70 hover:bg-surface-container-lowest/50'}"
            >
              <span
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2
                  border-glass-specular/90 bg-secondary-container font-title text-title-md
                  text-on-secondary-container shadow-sm"
              >{initialsFor(contact.name)}</span>
              <span class="min-w-0 flex-1 truncate font-title text-title-md text-on-surface">
                {contact.name}
              </span>
            </button>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</aside>
