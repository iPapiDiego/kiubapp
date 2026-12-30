<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import { publishRailTotal } from '../../../scripts/rail-totals';
  import { onMount, tick, untrack } from 'svelte';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import { isTauriRuntime } from '../../../lib/platform';
  import type { Chat } from '../../../types/wa';
  import {
    CHAT_OVERSCAN, computeVirtualWindow, formatUnread, matchesSearch, observeVirtualViewport, sortChats,
  } from '../../../scripts/chats-logic';
  import { chatRowHeight, currentTextScale, subscribeTextScale, type TextScale } from '../../../scripts/text-scale';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import {
    currentConversation, onConversationChange, refreshOpenConversations, selectConversation,
    singlePanelOpen,
  } from '../../../scripts/conversation-bus';
  import ChatRow from '../ChatRow.svelte';
  import Icon from '../../ui/Icon.svelte';
  import { pillGlide, rowMotion } from '../../../scripts/list-motion';

  type ChannelFilter = 'all' | 'unread';
  const FILTERS: { id: ChannelFilter; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: 'unread', label: 'No leídos' },
  ];
  const SEARCH_DEBOUNCE_MS = 150;

  const native = isTauriRuntime();
  const store = getChatsStore(native);
  let filter = $state<ChannelFilter>('all');
  let inputQuery = $state('');
  let query = $state('');
  let now = $state(Math.floor(Date.now() / 1000));
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let activeJid = $state<string | null>(null);
  let focusedJid = $state<string | null>(null);
  let scroller = $state<HTMLDivElement | null>(null);
  let searchInput = $state<HTMLInputElement | null>(null);
  let textScale = $state<TextScale>(currentTextScale());
  let sectionActive = $state(false);
  let restoringScroll = false;
  let pendingDemoOpen = $state(false);

  const visible = $derived(
    sortChats(
      store.channelChats.filter(
        (chat) =>
          (filter === 'all' || chat.unread > 0) && matchesSearch(chat, query),
      ),
    ),
  );
  const rowHeight = $derived(chatRowHeight(textScale));
  const win = $derived(computeVirtualWindow({
    scrollTop, viewportHeight, count: visible.length, rowHeight, overscan: CHAT_OVERSCAN,
  }));
  const visibleSlice = $derived(visible.slice(win.start, win.end));
  const focusedIndex = $derived(focusedJid ? visible.findIndex((chat) => chat.jid === focusedJid) : -1);
  const activeChat = $derived(activeJid ? store.channelChats.find((chat) => chat.jid === activeJid) ?? null : null);

  function resetScroll(): void {
    if (scroller) scroller.scrollTop = 0;
    scrollTop = 0;
  }

  function selectChannel(chat: Chat): void {
    activeJid = chat.jid;
    focusedJid = chat.jid;
    pendingDemoOpen = false;
    selectConversation({ jid: chat.jid, name: chat.name, kind: 'channel' }, { origin: 'channels' });
    scroller?.focus({ preventScroll: true });
  }

  function syncSectionConversation(): void {
    if (!sectionActive) return;
    if (activeChat) {
      pendingDemoOpen = false;
      selectConversation({ jid: activeChat.jid, name: activeChat.name, kind: 'channel' }, { origin: 'channels' });
      return;
    }
    if (!native) {
      if (!singlePanelOpen()) return;
      const first = visible[0];
      if (first) { selectChannel(first); return; }
      pendingDemoOpen = true;
      return;
    }
    selectConversation(null, { origin: 'channels' });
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
    } else if (event.key === 'Enter' && focusedIndex >= 0) {
      event.preventDefault();
      const target = visible[focusedIndex];
      if (target) selectChannel(target);
    }
  }

  function chipClass(active: boolean): string {
    const base = 'glass-chip inline-flex shrink-0 items-center justify-center rounded-full '
      + 'px-gutter-sm py-gutter-xs font-label text-label-md transition-colors duration-state-change '
      + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
    return active
      ? `${base} text-on-secondary-container`
      : `${base} text-on-surface hover:bg-surface-container-lowest/85`;
  }

  $effect(() => {
    const next = inputQuery.trim();
    if (next === query) return;
    const timer = setTimeout(() => { query = next; resetScroll(); }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  let knownChannelJids: Set<string> | null = null;
  $effect(() => {
    const chats = store.channelChats;
    const jids = new Set(chats.map((chat) => chat.jid));
    const current = currentConversation()?.jid ?? null;
    const disappeared = knownChannelJids !== null && current !== null
      && knownChannelJids.has(current) && !jids.has(current);
    knownChannelJids = jids;
    refreshOpenConversations(chats);
    if (disappeared && !native && sectionActive && singlePanelOpen()) {
      const first = visible[0];
      if (first) selectChannel(first);
    }
  });

  $effect(() => {
    if (activeJid && !activeChat) activeJid = null;
  });

  $effect(() => {
    sectionActive;
    visible;
    if (!sectionActive || !pendingDemoOpen || native) return;
    const first = visible[0];
    if (first) selectChannel(first);
  });

  $effect(() => {
    const element = scroller;
    if (!element) return;
    return untrack(() => observeVirtualViewport(element, () => scrollTop,
      (value) => { scrollTop = value; }, (value) => { viewportHeight = value; }));
  });

  $effect(() => {
    publishRailTotal('channels-unread-total', store.channelsUnreadTotal);
  });

  onMount(() => {
    const stop = store.start();
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    const stopTextScale = subscribeTextScale((scale) => { textScale = scale; });
    const stopConversation = onConversationChange(() => {
      if (!sectionActive) return;
      const jid = currentConversation()?.jid ?? null;
      const chat = jid ? store.channelChats.find((item) => item.jid === jid) : null;
      if (chat) pendingDemoOpen = false;
      activeJid = chat ? chat.jid : null;
    });
    const onView = (event: Event): void => {
      const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
        const wasActive = sectionActive;
      sectionActive = detail?.section === 'channels' && detail?.panel === 'whatsapp';
      if (!sectionActive) restoringScroll = true;
      pendingDemoOpen = sectionActive && !native && singlePanelOpen();
        if (sectionActive && !wasActive) requestAnimationFrame(() => {
          if (!sectionActive) return;
          if (!scroller?.clientHeight) { restoringScroll = false; return; }
          scroller.scrollTop = scrollTop;
          scrollTop = scroller.scrollTop;
        restoringScroll = false;
        });
      void tick().then(syncSectionConversation);
    };
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (!nextLocked) return;
      activeJid = null;
      focusedJid = null;
    };
    const onOpen = (event: Event): void => {
      const jid = (event as CustomEvent<{ chatJid?: string }>).detail?.chatJid;
      if (!jid) return;
      const chat = store.channelChats.find((item) => item.jid === jid);
      if (!chat) return;
      filter = 'all';
      inputQuery = '';
      query = '';
      selectChannel(chat);
    };
    const pane = document.querySelector<HTMLElement>('#channels-pane');
    sectionActive = Boolean(pane && !pane.hidden);
    if (sectionActive && !native && singlePanelOpen()) pendingDemoOpen = true;
    if (sectionActive) void tick().then(syncSectionConversation);
    window.addEventListener('shell-view-changed', onView);
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('shell-open-chat', onOpen);
    return () => {
      stop();
      stopTextScale();
      stopConversation();
      stopClock();
      window.removeEventListener('shell-view-changed', onView);
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('shell-open-chat', onOpen);
    };
  });
</script>

<aside
  aria-label="Lista de canales"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <header data-window-title class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Canales</h1>
      {#if store.channelsUnreadTotal > 0}
        <span
          data-private
          class="shrink-0 rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:60%]
            px-gutter-sm py-0.5 font-label text-label-sm tabular-nums text-primary shadow-sm"
          >{formatUnread(store.channelsUnreadTotal)}</span
        >
      {/if}
    </div>
    <span class="shrink-0 glass-field rounded-full px-gutter-sm py-0.5 font-label text-label-sm text-on-surface-variant">
      Solo lectura
    </span>
  </header>

  <form role="search" onsubmit={(event) => event.preventDefault()}
    class="glass-field flex w-full items-center gap-gutter-xs rounded-full px-gutter-md
      py-gutter-sm transition-colors duration-state-change">
    <Icon name="search" class="h-[18px] w-[18px] text-on-surface-variant" />
    <input type="search" aria-label="Buscar canales" placeholder="Buscar canales"
      bind:value={inputQuery} bind:this={searchInput}
      class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none" />
  </form>

  <div use:pillGlide={filter} role="group" aria-label="Filtrar canales" class="flex flex-wrap items-center gap-gutter-xs px-gutter-xs">
    {#each FILTERS as item (item.id)}
      <button type="button" aria-pressed={filter === item.id} onclick={() => { filter = item.id; resetScroll(); }}
        class={chipClass(filter === item.id)}>{item.label}</button>
    {/each}
  </div>

  <div use:smoothWheel bind:this={scroller} role="listbox" aria-label="Canales" tabindex="0"
    aria-activedescendant={focusedIndex >= 0 ? `channel-option-${focusedIndex}` : undefined}
    onscroll={() => { if (sectionActive && !restoringScroll && scroller?.clientHeight) scrollTop = scroller.scrollTop; }}
    onkeydown={handleListKey}
    class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto pr-0.5 focus-visible:outline-primary">
    {#if !store.channelsLoaded && store.channelChats.length === 0}
      <div class="motion-skeleton" role="status"><span class="sr-only">Cargando canales…</span></div>
    {:else if store.channelChats.length === 0}
      <div class="glass-card mx-gutter-xs mt-gutter-md flex flex-col items-center gap-gutter-sm rounded-2xl p-gutter-lg text-center">
        <Icon name="campaign" class="h-8 w-8 text-primary" />
        <p class="font-title text-title-md text-on-surface">No hay canales</p>
        <p class="font-body text-body-sm text-on-surface-variant">
          Los canales a los que te suscribas aparecerán aquí, separados de tus chats.
        </p>
      </div>
    {:else if visible.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        {query.trim() ? 'Sin resultados en canales' : filter === 'unread' ? 'No hay canales sin leer' : 'No hay canales'}
      </p>
    {:else}
      <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
        <div class="absolute inset-x-0 flex flex-col" style={`transform: translateY(${win.offsetTop}px)`}
          use:rowMotion={{ chats: visible, start: win.start, end: win.end, rowHeight, context: `${filter}|${query}` }}>
          {#each visibleSlice as chat, index (chat.jid)}
            <div class="shrink-0" style={`height: ${rowHeight}px`} data-jid={chat.jid}>
              <ChatRow {chat} active={activeJid === chat.jid} focused={focusedJid === chat.jid}
                {now} optionId={`channel-option-${win.start + index}`} onselect={(jid) => {
                  const target = visible.find((item) => item.jid === jid);
                  if (target) selectChannel(target);
                }} />
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</aside>
