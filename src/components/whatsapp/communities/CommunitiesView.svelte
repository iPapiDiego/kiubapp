<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import type { WaCommunity, WaCommunityGroup } from '../../../types/wa';
  import { initialsFor } from '../../../scripts/chats-logic';
  import {
    announcementPreview,
    announcementTime,
    communityMeta,
    findAnnouncement,
    groupPreview,
    groupTime,
    regularGroups,
    sortCommunities,
  } from '../../../scripts/communities-logic';
  import { selectConversation } from '../../../scripts/conversation-bus';
  import { loadCommunities } from '../../../scripts/f5-data';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import {
    clearMediaCaches,
    isShellReady,
  } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import { GROUP_ICONS, ICON, ICON_BUTTON } from './communities-icons';
  import CommunitiesList from './CommunitiesList.svelte';
  const demo = !isTauriRuntime();
  let communities = $state<WaCommunity[]>([]);
  let loading = $state(true);
  let error = $state('');
  let selectedJid = $state<string | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));

  const ordered = $derived(sortCommunities(communities));
  const selected = $derived(ordered.find((entry) => entry.jid === selectedJid) ?? ordered[0] ?? null);
  const announcement = $derived(selected ? findAnnouncement(selected) : null);
  const groups = $derived(selected ? regularGroups(selected) : []);



  $effect(() => {
    if (ordered.length === 0) {
      if (selectedJid !== null) selectedJid = null;
      return;
    }
    if (!ordered.some((entry) => entry.jid === selectedJid)) selectedJid = ordered[0]!.jid;
  });

  onMount(() => {
    let active = true;
    let loadSeq = 0;

    function clearView(): void {
      loadSeq += 1;
      communities = [];
      loading = true;
      error = '';
      selectedJid = null;
    }

    function loadData(force: boolean): void {
      if (!active) return;
      const generation = accountGeneration();
      const seq = ++loadSeq;
      const hadData = communities.length > 0;
      if (!hadData) loading = true;
      void retryUntil(() => loadCommunities(force), {
        isCancelled: () => !active || seq !== loadSeq || generation !== accountGeneration()
          || !isShellReady(),
      })
        .then((list) => {
          if (!active || seq !== loadSeq || generation !== accountGeneration()) return;
          communities = list;
          error = '';
        })
        .catch(() => {
          // Cancelado por bloqueo o cambio de cuenta: se recargará al volver.
        })
        .finally(() => {
          if (
            active && seq === loadSeq && generation === accountGeneration() && isShellReady()
          ) {
            loading = false;
          }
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



  function openGroup(group: WaCommunityGroup): void {
    window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section: 'chats' } }));
    selectConversation({ jid: group.jid, name: group.name, kind: 'group' });
  }
</script>

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <CommunitiesList
    {ordered}
    {selected}
    {loading}
    {error}
    {now}
    onselect={(jid) => {
      selectedJid = jid;
    }}
  />

  <main class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md">
    {#if selected}
      <header
        class="flex items-center justify-between gap-gutter-md border-b border-glass-specular/60
          bg-surface-container-lowest/45 px-gutter-xl py-gutter-lg backdrop-blur-xl"
      >
        <div class="flex min-w-0 items-center gap-gutter-md">
          <span
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2
              border-glass-specular/90 bg-primary-container font-title text-title-md
              text-on-primary-container shadow-sm"
            aria-hidden="true">{initialsFor(selected.name)}</span
          >
          <div class="min-w-0">
            <h2 class="truncate font-headline text-headline-md text-on-surface">{selected.name}</h2>
            <p class="truncate text-body-sm text-on-surface-variant">{communityMeta(selected)}</p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-gutter-xs">
          <button
            type="button"
            aria-label="Añadir grupo (próximamente)"
            title="Próximamente"
            disabled
            class={ICON_BUTTON}
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={ICON.plus} />
            </svg>
          </button>
          <button
            type="button"
            aria-label="Información de comunidad (próximamente)"
            title="Próximamente"
            disabled
            class={ICON_BUTTON}
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={ICON.info} />
            </svg>
          </button>
        </div>
      </header>

      <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-lg overflow-y-auto p-gutter-xl">
        <button
          type="button"
          onclick={() => {
            if (announcement) openGroup(announcement);
          }}
          disabled={!announcement}
          aria-label={`Avisos de la comunidad: ${announcementPreview(selected)}`}
          class="flex w-full items-center justify-between gap-gutter-md rounded-2xl border
            border-glass-specular bg-surface-container-lowest/70 p-gutter-lg text-left shadow-md
            backdrop-blur-xl disabled:cursor-default"
        >
          <span class="flex min-w-0 items-center gap-gutter-md">
            <span
              class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full
                bg-primary text-on-primary shadow-sm"
              aria-hidden="true"
            >
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                <path d={ICON.campaign} />
              </svg>
            </span>
            <span class="flex min-w-0 flex-col gap-0.5">
              <span class="flex items-center gap-gutter-sm">
                <span class="font-title text-title-md text-on-surface">Avisos de la comunidad</span>
                {#if demo}
                  <span
                    class="shrink-0 rounded-full bg-secondary-container px-gutter-sm py-gutter-xs
                      font-label text-label-sm text-primary"
                    >Fijado</span
                  >
                {/if}
              </span>
              <span class="truncate text-body-sm text-on-surface-variant">
                {announcementPreview(selected)}
              </span>
            </span>
          </span>
          <span class="shrink-0 font-mono text-mono-sm tabular-nums text-primary">
            {announcementTime(selected, now)}
          </span>
        </button>

        <section class="flex flex-col gap-gutter-md">
          <h3 class="font-title text-title-lg text-on-surface">Grupos en esta comunidad</h3>
          {#if groups.length === 0}
            <p class="text-body-sm text-on-surface-variant">Esta comunidad no tiene grupos.</p>
          {:else}
            <div
              class="flex flex-col divide-y divide-glass-specular/50 rounded-2xl border
                border-glass-specular/90 bg-surface-container-lowest/65 px-gutter-lg shadow-sm
                backdrop-blur-xl"
            >
              {#each groups as group, index (group.jid)}
                <button
                  type="button"
                  onclick={() => openGroup(group)}
                  class="flex w-full items-center justify-between gap-gutter-md py-gutter-md
                    text-left transition-colors duration-state-change"
                >
                  <span class="flex min-w-0 items-center gap-gutter-md">
                    <span
                      class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full
                        bg-secondary-container text-primary"
                      aria-hidden="true"
                    >
                      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                        <path d={GROUP_ICONS[index % GROUP_ICONS.length]} />
                      </svg>
                    </span>
                    <span class="flex min-w-0 flex-col">
                      <span class="truncate font-title text-title-md text-on-surface">
                        {group.name}
                      </span>
                      <span class="truncate text-body-sm text-on-surface-variant">
                        {groupPreview(group)}
                      </span>
                    </span>
                  </span>
                  <span class="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {groupTime(group, now)}
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        </section>
      </div>
    {:else if !loading}
      <div class="flex h-full items-center justify-center">
        <p class="text-body-sm text-on-surface-variant">Selecciona una comunidad</p>
      </div>
    {/if}
  </main>
</div>
