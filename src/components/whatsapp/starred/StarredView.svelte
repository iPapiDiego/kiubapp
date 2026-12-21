<script lang="ts">
  import { onMount } from 'svelte';
  import searchIcon from '../../../assets/icons/search.svg?raw';
  import type { Message } from '../../../types/wa';
  import type { ChatMeta } from '../../../scripts/media-logic';
  import {
    buildStarredFilters,
    filterStarred,
    starredTarget,
  } from '../../../scripts/starred-logic';
  import { SEARCH_DEBOUNCE_MS, initialsFor } from '../../../scripts/chats-logic';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import {
    clearMediaCaches,
    isShellReady,
    loadChatMeta,
    loadStarred,
    openChatInShell,
    setMessageStarred,
  } from '../../../scripts/media-data';
  import StarredCard from './StarredCard.svelte';

  let messages = $state<Message[]>([]);
  let chats = $state<Record<string, ChatMeta>>({});
  let loading = $state(true);
  let senderJid = $state<string | null>(null);
  let inputQuery = $state('');
  let query = $state('');
  let now = $state(Math.floor(Date.now() / 1000));
  let removingIds = $state<string[]>([]);
  let status = $state('');

  const ICON = {
    star: 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73'
      + 'L5.82 21z',
    more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 '
      + '2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  };

  const filters = $derived(buildStarredFilters(messages));
  const visible = $derived(filterStarred(messages, { senderJid, query }, chats));
  const activeSummary = $derived(filters.find((filter) => filter.senderJid === senderJid)?.summary);

  $effect(() => {
    const next = inputQuery.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      query = next;
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  onMount(() => {
    let active = true;
    let loadSeq = 0;

    function clearView(): void {
      loadSeq += 1;
      messages = [];
      chats = {};
      loading = true;
      senderJid = null;
      inputQuery = '';
      query = '';
      removingIds = [];
      status = '';
    }

    function loadData(force: boolean): void {
      if (!active) return;
      const generation = accountGeneration();
      const seq = ++loadSeq;
      if (messages.length === 0) loading = true;
      void loadChatMeta(force).then((meta) => {
        if (!active || seq !== loadSeq || generation !== accountGeneration()) return;
        chats = meta;
      });
      void loadStarred(force).then((list) => {
        if (!active || seq !== loadSeq || generation !== accountGeneration()) return;
        messages = list;
        loading = false;
      });
    }

    const stopAccount = onAccountChange((change) => {
      if (!active) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        clearView();
        return;
      }
      if (isShellReady()) loadData(true);
    });
    if (isShellReady()) loadData(false);
    const clock = setInterval(() => {
      now = Math.floor(Date.now() / 1000);
    }, 60_000);
    return () => {
      active = false;
      stopAccount();
      clearInterval(clock);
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
    messages = messages.filter((item) => item.id !== message.id);
    if (senderJid && !messages.some((item) => item.sender_jid === senderJid)) senderJid = null;
    status = 'Mensaje quitado de destacados.';
  }

  function goToChat(message: Message): void {
    openChatInShell(message.chat_jid);
  }

  function folderClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md text-left '
      + 'transition-all duration-state-change';
    if (active) {
      return `${base} border border-glass-specular bg-surface-container-lowest/70 shadow-md `
        + 'ring-1 ring-glass-specular/50 backdrop-blur-xl';
    }
    return `${base} border border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <aside
    aria-label="Filtros de destacados"
    class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r
      border-glass-specular/60 bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
  >
    <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
      <div class="flex min-w-0 items-center gap-gutter-sm">
        <h1 class="font-headline text-headline-lg text-on-surface">Destacados</h1>
        <span
          class="shrink-0 rounded-full border border-glass-specular/80
            bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-primary shadow-sm"
          >{messages.length}</span
        >
      </div>
      <button
        type="button"
        aria-label="Opciones de destacados"
        disabled
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface shadow-sm
          backdrop-blur-xl disabled:opacity-50"
      >
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.more} />
        </svg>
      </button>
    </header>

    <form
      role="search"
      onsubmit={(event) => event.preventDefault()}
      class="flex w-full items-center gap-gutter-sm rounded-full border border-glass-specular/90
        bg-surface-container-lowest/55 px-gutter-lg py-gutter-sm shadow-sm backdrop-blur-xl
        transition-colors duration-state-change focus-within:border-primary/45
        focus-within:bg-surface-container-lowest/85"
    >
      <span
        class="inline-flex h-5 w-5 shrink-0 items-center justify-center text-on-surface-variant
          [&>svg]:h-full [&>svg]:w-full"
        aria-hidden="true">{@html searchIcon}</span
      >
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

    <div
      class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto
        pr-0.5"
    >
      {#each filters as item (item.senderJid ?? 'all')}
        {@const active = senderJid === item.senderJid}
        <button
          type="button"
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
              <svg class="h-[22px] w-[22px]" viewBox="0 0 24 24" fill="currentColor">
                <path d={ICON.star} />
              </svg>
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

  <main
    class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md"
  >
    <header
      class="flex items-center justify-between gap-gutter-md border-b border-glass-specular/60
        bg-surface-container-lowest/45 px-gutter-xl py-gutter-lg backdrop-blur-xl"
    >
      <div class="min-w-0">
        <h2 class="font-headline text-headline-md text-on-surface">Mensajes destacados</h2>
        <p class="truncate text-body-sm text-on-surface-variant">
          Acceso rápido a fotos, direcciones y notas importantes
        </p>
      </div>
      {#if activeSummary}
        <span
          class="hidden shrink-0 rounded-full border border-glass-specular/80
            bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label text-label-sm
            text-primary shadow-sm xl:inline-flex"
          >{activeSummary}</span
        >
      {/if}
    </header>
    <p class="sr-only" role="status" aria-live="polite">{status}</p>

    <div
      class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-md overflow-y-auto
        p-gutter-xl"
    >
      {#if loading}
        <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
          Cargando destacados…
        </p>
      {:else if visible.length === 0}
        <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
          {messages.length === 0
            ? 'Aún no hay mensajes destacados'
            : 'No hay mensajes que coincidan'}
        </p>
      {:else}
        {#each visible as message, index (message.id)}
          <StarredCard
            {message}
            chatName={chats[message.chat_jid]?.name ?? 'Chat'}
            target={starredTarget(message, chats)}
            {now}
            featured={index === 0}
            removing={removingIds.includes(message.id)}
            onremove={() => removeStar(message)}
            onopenchat={() => goToChat(message)}
          />
        {/each}
      {/if}
    </div>
  </main>
</div>
