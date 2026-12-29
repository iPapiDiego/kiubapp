<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import type { ChatMeta } from '../../../scripts/media-logic';
  import {
    buildStarredFilters,
    filterStarred,
    starredTarget,
  } from '../../../scripts/starred-logic';
  import { isTauriRuntime } from '../../../lib/platform';
  import { SEARCH_DEBOUNCE_MS, initialsFor } from '../../../scripts/chats-logic';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import { onChatCleared } from '../../../lib/tauri/wa';
  import { isClearedByChatEvent, subscribeChatCleared } from '../../../scripts/chat-cleared';
  import { clearChatMediaCaches } from '../../../scripts/conversation-media';
  import {
    clearMediaCaches,
    forgetChatMediaCache,
    isShellReady,
    loadChatMeta,
    loadStarredPage,
    openChatInShell,
    setMessageStarred,
  } from '../../../scripts/media-data';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import {
    EMPTY_MEDIA_PAGE,
    MediaPager,
    type MediaPageSnapshot,
  } from '../../../scripts/media-pagination';
  import StarredCard from './StarredCard.svelte';
  import Icon from '../../ui/Icon.svelte';
  import { staggerOnShow } from '../../ui/motion';

  const LOAD_MORE_THRESHOLD_PX = 320;
  const RETRY_BUTTON = 'glass-button inline-flex min-h-9 items-center rounded-full px-gutter-lg '
    + 'py-gutter-xs font-label text-label-sm text-primary transition-colors '
    + 'duration-state-change focus-visible:outline-primary';

  let feed = $state<MediaPageSnapshot>(EMPTY_MEDIA_PAGE);
  const pager = new MediaPager(loadStarredPage, (next) => {
    feed = next;
  });
  let chats = $state<Record<string, ChatMeta>>({});
  let senderJid = $state<string | null>(null);
  let inputQuery = $state('');
  let query = $state('');
  let now = $state(Math.floor(Date.now() / 1000));
  let removingIds = $state<string[]>([]);
  let removedIds = $state<string[]>([]);
  let status = $state('');
  let scroller = $state<HTMLDivElement | null>(null);
  let scrollTick = $state(0);

  const messages = $derived(feed.messages.filter((item) => !removedIds.includes(item.id)));
  const loading = $derived(feed.loading && feed.messages.length === 0);
  const partial = $derived(feed.hasMore && messages.length > 0);
  const filters = $derived(buildStarredFilters(messages, partial));
  const visible = $derived(filterStarred(messages, { senderJid, query }, chats));
  const activeSummary = $derived(filters.find((filter) => filter.senderJid === senderJid)?.summary);

  let lastScope: string | null = null;
  $effect(() => {
    const next = `${senderJid ?? ''}|${query}`;
    if (lastScope === null) {
      lastScope = next;
      return;
    }
    if (next === lastScope) return;
    lastScope = next;
    pager.setQuery(next);
    if (isShellReady() && !pager.snapshot.loadedOnce && !pager.snapshot.loading && !pager.snapshot.error) {
      void pager.loadFirst();
    }
  });

  $effect(() => {
    const next = inputQuery.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      query = next;
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const el = scroller;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      scrollTick += 1;
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  $effect(() => {
    void scrollTick;
    void visible.length;
    void messages.length;
    if (!feed.hasMore || feed.loadingMore || feed.error || feed.loading) return;
    const el = scroller;
    if (!el || el.clientHeight === 0 || el.clientWidth === 0) return;
    if (visible.length === 0) {
      void pager.loadMore();
      return;
    }
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - LOAD_MORE_THRESHOLD_PX;
    if (atEnd) void pager.loadMore();
  });

  onMount(() => {
    let active = true;
    let loadSeq = 0;

    function clearView(): void {
      loadSeq += 1;
      pager.reset();
      chats = {};
      senderJid = null;
      inputQuery = '';
      query = '';
      removingIds = [];
      removedIds = [];
      status = '';
    }

    function release(): void {
      loadSeq += 1;
      pager.reset();
      chats = {};
      removingIds = [];
      removedIds = [];
      status = '';
    }

    function loadData(force: boolean, keep = false): Promise<unknown> | void {
      if (!active) return;
      const generation = accountGeneration();
      const seq = ++loadSeq;
      void loadChatMeta(force).then((meta) => {
        if (!active || seq !== loadSeq || generation !== accountGeneration()) return;
        if (!isShellReady()) return;
        chats = meta;
      });
      if (!keep) return pager.loadFirst();
      // Las estrellas quitadas antes de releer ya no vienen; las de ahora siguen ocultas.
      const before = removedIds;
      return pager.refresh().then((updated) => {
        // La demo no guarda el cambio: su fixture volvería a traer el mensaje.
        if (updated && isTauriRuntime()) removedIds = removedIds.filter((id) => !before.includes(id));
      });
    }

    const life = watchSectionData({
      section: 'starred',
      release,
      unload: () => {
        loadSeq += 1;
        pager.reset();
        chats = {};
      },
      busy: () => removingIds.length > 0,
      restore: () => loadData(false),
      revalidate: () => loadData(false, true),
    });
    const stopAccount = onAccountChange((change) => {
      if (!active) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        clearView();
        return;
      }
      if (isShellReady() && !life.isReleased()) void loadData(true, true);
    });
    if (isShellReady()) loadData(false);
    const stopCleared = isTauriRuntime()
      ? subscribeChatCleared(onChatCleared, (event) => {
          if (!active) return;
          pager.removeMatching((message) => isClearedByChatEvent(message, event));
          forgetChatMediaCache(event.chat_jid);
          clearChatMediaCaches(event.chat_jid);
        })
      : () => {};
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    return () => {
      active = false;
      stopCleared();
      life.stop();
      stopAccount();
      stopClock();
      pager.dispose();
    };
  });

  async function removeStar(message: Message): Promise<void> {
    if (removingIds.includes(message.id)) return;
    const generation = accountGeneration();
    removingIds = [...removingIds, message.id];
    status = '';
    const ok = await setMessageStarred(message.chat_jid, message.id, false);
    if (generation !== accountGeneration()) return;
    removingIds = removingIds.filter((id) => id !== message.id);
    if (!ok) {
      status = 'No se pudo quitar la estrella.';
      return;
    }
    const nextRemoved = [...removedIds, message.id];
    removedIds = nextRemoved;
    if (
      senderJid &&
      !pager.snapshot.messages.some(
        (item) => item.id !== message.id && !nextRemoved.includes(item.id) && item.sender_jid === senderJid,
      )
    ) {
      senderJid = null;
    }
    status = 'Mensaje quitado de destacados.';
  }

  function goToChat(message: Message): void {
    openChatInShell(message.chat_jid);
  }

  function folderClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md text-left '
      + 'transition-all duration-state-change border ';
    if (active) return `${base} glass-row-active ring-1 ring-glass-specular/50`;
    return `${base} border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <aside
    aria-label="Filtros de destacados"
    class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
  >
    <header data-window-title class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
      <div class="flex min-w-0 items-center gap-gutter-sm">
        <h1 class="font-headline text-headline-lg text-on-surface">Destacados</h1>
        <span
          data-private
          class="shrink-0 rounded-full border border-glass-specular/80
            glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-primary shadow-sm"
          >{loading && messages.length === 0 ? '…' : `${messages.length}${partial ? '+' : ''}`}</span
        >
      </div>
      <button
        type="button"
        aria-label="Opciones de destacados"
        disabled
        class="glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
          text-on-surface transition-colors duration-state-change disabled:opacity-50"
      >
        <Icon name="more_horiz" class="h-[18px] w-[18px]" />
      </button>
    </header>

    <form
      role="search"
      onsubmit={(event) => event.preventDefault()}
      class="glass-field flex w-full items-center gap-gutter-sm rounded-full px-gutter-lg
        py-gutter-sm transition-colors duration-state-change"
    >
      <Icon name="search" class="h-[18px] w-[18px] text-on-surface-variant" />
      <input
        type="search"
        aria-label="Buscar mensajes destacados"
        placeholder="Buscar mensajes destacados"
        value={inputQuery}
        oninput={(event) => {
          inputQuery = event.currentTarget.value;
        }}
        class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface
          placeholder:text-on-surface-variant focus-visible:outline-none"
      />
    </form>

    <div use:smoothWheel
      class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto
        pr-0.5"
    >
      {#each filters as item (item.senderJid ?? 'all')}
        {@const active = senderJid === item.senderJid}
        <button
          type="button"
          data-private
          aria-pressed={active}
          onclick={() => {
            senderJid = item.senderJid;
          }}
          class={folderClass(active)}
        >
          {#if item.senderJid === null}
            <span
              class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
                border-glass-specular bg-primary text-on-primary shadow-sm"
              aria-hidden="true"
            >
              <Icon name="star_fill" class="h-[22px] w-[22px]" />
            </span>
          {:else}
            <span
              class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
                border-glass-specular/90 bg-secondary-container font-title text-title-md
                text-on-secondary-container shadow-sm"
              aria-hidden="true">{initialsFor(item.name)}</span
            >
          {/if}
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate font-title text-title-md text-on-surface">{item.name}</span>
            <span
              class="truncate text-body-sm {active ? 'text-primary' : 'text-on-surface-variant'}"
              >{item.summary}</span
            >
          </span>
        </button>
      {/each}
    </div>
  </aside>

  <main class="glass-main flex h-full min-h-0 min-w-0 flex-col">
    <header data-window-corner
      class="glass-bar flex items-center justify-between gap-gutter-md border-b
        border-glass-specular/60 px-gutter-xl py-gutter-lg"
    >
      <div class="min-w-0">
        <h2 class="font-headline text-headline-md text-on-surface">Mensajes destacados</h2>
        <p class="truncate text-body-sm text-on-surface-variant">
          Acceso rápido a fotos, direcciones y notas importantes
        </p>
      </div>
      {#if activeSummary}
        <span
          data-private
          class="hidden shrink-0 rounded-full border border-glass-specular/80
            glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label text-label-sm
            text-primary shadow-sm xl:inline-flex"
          >{activeSummary}</span
        >
      {/if}
    </header>
    <p class="sr-only" role="status" aria-live="polite">{status}</p>

    <div use:smoothWheel
      bind:this={scroller}
      use:staggerOnShow={':scope > article'}
      onscroll={() => {
        scrollTick += 1;
      }}
      class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-md overflow-y-auto
        p-gutter-xl"
    >
      {#if loading}
        <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
          Cargando destacados…
        </p>
      {:else if visible.length === 0 && feed.error}
        <div
          role="alert"
          class="flex flex-1 flex-col items-center justify-center gap-gutter-sm py-section
            text-center"
        >
          <p class="font-body text-body-sm text-error">
            {messages.length === 0
              ? 'No se pudieron cargar los mensajes destacados'
              : 'No se pudieron cargar más mensajes destacados'}
          </p>
          <button type="button" onclick={() => void pager.retry()} class={RETRY_BUTTON}>
            Reintentar
          </button>
        </div>
      {:else if visible.length === 0 && (feed.loadingMore || feed.hasMore)}
        <p
          role="status"
          class="py-section text-center font-body text-body-sm text-on-surface-variant"
        >
          Cargando más…
        </p>
      {:else if visible.length === 0}
        {#if messages.length === 0}
          <div
            class="flex flex-1 flex-col items-center justify-center gap-gutter-md rounded-2xl
              glass-card px-gutter-xl py-section text-center"
          >
            <span
              class="inline-flex h-16 w-16 shrink-0 items-center justify-center rounded-full border
                border-glass-specular bg-secondary-container text-primary shadow-sm"
              aria-hidden="true"
            >
              <Icon name="star" class="h-8 w-8" />
            </span>
            <div class="flex max-w-md flex-col gap-gutter-xs">
              <h3 class="font-title text-title-lg text-on-surface">
                Aún no tienes mensajes destacados
              </h3>
              <p class="font-body text-body-md text-on-surface-variant">
                En un chat, pulsa «Más opciones» en un mensaje y elige «Destacar» para guardarlo
                aquí.
              </p>
            </div>
          </div>
        {:else}
          <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
            No hay mensajes que coincidan
          </p>
        {/if}
      {:else}
        {#each visible as message (message.id)}
          <StarredCard
            {message}
            chatName={chats[message.chat_jid]?.name ?? 'Chat'}
            target={starredTarget(message, chats)}
            {now}
            removing={removingIds.includes(message.id)}
            onremove={() => removeStar(message)}
            onopenchat={() => goToChat(message)}
          />
        {/each}
        {#if feed.loadingMore}
          <p
            role="status"
            aria-live="polite"
            class="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant"
          >
            Cargando más…
          </p>
        {:else if feed.error}
          <div
            role="alert"
            class="flex flex-wrap items-center justify-center gap-gutter-sm py-gutter-lg text-center"
          >
            <p class="font-body text-body-sm text-error">
              No se pudieron cargar más mensajes destacados
            </p>
            <button type="button" onclick={() => void pager.retry()} class={RETRY_BUTTON}>
              Reintentar
            </button>
          </div>
        {/if}
      {/if}
    </div>
  </main>
</div>
