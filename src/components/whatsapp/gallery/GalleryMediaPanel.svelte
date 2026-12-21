<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import type { ChatMeta } from '../../../scripts/media-logic';
  import {
    buildGalleryRows,
    columnsForWidth,
    computeGalleryWindow,
  } from '../../../scripts/media-logic';
  import GalleryCard from './GalleryCard.svelte';
  import GalleryDocCard from './GalleryDocCard.svelte';

  interface Props {
    items: Message[];
    chats: Record<string, ChatMeta>;
    now: number;
    loading: boolean;
    selectionMode: boolean;
    selectedIds: string[];
    title: string;
    onactivate: (message: Message) => void;
  }

  let {
    items,
    chats,
    now,
    loading,
    selectionMode,
    selectedIds,
    title,
    onactivate,
  }: Props = $props();

  const ICON = {
    grid: 'M3 3v8h8V3H3zm6 6H5V5h4v4zm-6 4v8h8v-8H3zm6 6H5v-4h4v4zm4-16v8h8V3h-8z' +
      'm6 6h-4V5h4v4zm-6 4v8h8v-8h-8zm6 6h-4v-4h4v4z',
    sort: 'M3 18h6v-2H3v2zM3 6v2h18V6H3zm0 7h12v-2H3v2z',
  };

  let scroller = $state<HTMLDivElement | null>(null);
  let width = $state(780);
  let viewportHeight = $state(600);
  let scrollTop = $state(0);
  let lastKey = $state('');

  const columns = $derived(columnsForWidth(width));
  const rows = $derived(buildGalleryRows(items, columns));
  const win = $derived(computeGalleryWindow(rows, scrollTop, viewportHeight));
  const visibleRows = $derived(rows.slice(win.start, win.end));
  const selectedSet = $derived(new Set(selectedIds));

  $effect(() => {
    const key = `${items.length}:${columns}:${items[0]?.id ?? ''}:${items.at(-1)?.id ?? ''}`;
    if (lastKey === key) return;
    lastKey = key;
    scrollTop = 0;
    if (scroller) scroller.scrollTop = 0;
  });

  onMount(() => {
    const element = scroller;
    if (!element) return;
    const measure = (): void => {
      width = element.clientWidth;
      viewportHeight = element.clientHeight;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });

  function chatNameFor(message: Message): string {
    return chats[message.chat_jid]?.name ?? message.sender_name ?? 'Chat';
  }
</script>

<div class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md">
  <header
    class="flex items-center justify-between gap-gutter-md border-b border-glass-specular/60
      bg-surface-container-lowest/45 px-gutter-xl py-gutter-lg backdrop-blur-xl"
  >
    <div class="min-w-0">
      <div class="flex items-center gap-gutter-sm">
        <h2 class="truncate font-headline text-headline-md text-on-surface">{title}</h2>
      </div>
      <p class="truncate text-body-sm text-on-surface-variant">
        {loading
          ? 'Cargando archivos multimedia y documentos recientes'
          : `${items.length} archivos multimedia y documentos recientes`}
      </p>
    </div>
    <div class="flex shrink-0 items-center gap-gutter-sm">
      <span
        role="img"
        aria-label="Vista en cuadrícula"
        class="inline-flex h-9 w-9 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/70 text-primary shadow-sm
          backdrop-blur-xl"
      >
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.grid} />
        </svg>
      </span>
      <span
        role="img"
        aria-label="Ordenado por fecha, más recientes primero"
        class="inline-flex h-9 w-9 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/70 text-on-surface shadow-sm
          backdrop-blur-xl"
      >
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.sort} />
        </svg>
      </span>
    </div>
  </header>

  <div
    bind:this={scroller}
    onscroll={() => {
      if (scroller) scrollTop = scroller.scrollTop;
    }}
    tabindex="0"
    role="region"
    aria-label="Cuadrícula de multimedia"
    class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto p-gutter-xl
      focus-visible:outline-primary"
  >
    {#if loading}
      <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
        Cargando multimedia…
      </p>
    {:else if items.length === 0}
      <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
        No hay archivos que coincidan con el filtro
      </p>
    {:else}
      <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
        <div class="absolute inset-x-0" style={`transform: translateY(${win.offsetTop}px)`}>
          {#each visibleRows as row (row.key)}
            <div style={`height: ${row.height}px`}>
              {#if row.kind === 'month'}
                <div class="flex items-center justify-between pb-gutter-sm">
                  <h3 class="font-title text-title-lg text-on-surface">{row.label}</h3>
                  <span class="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {row.meta}
                  </span>
                </div>
              {:else if row.kind === 'grid'}
                <div
                  class="grid h-full gap-gutter-md pb-gutter-md"
                  style={`grid-template-columns: repeat(${columns}, minmax(0, 1fr))`}
                >
                  {#each row.items as message (message.id)}
                    <GalleryCard
                      {message}
                      chatName={chatNameFor(message)}
                      {now}
                      {selectionMode}
                      selected={selectedSet.has(message.id)}
                      {onactivate}
                    />
                  {/each}
                </div>
              {:else if row.kind === 'docs-header'}
                <div class="pb-gutter-sm">
                  <h3 class="font-title text-title-lg text-on-surface">{row.label}</h3>
                </div>
              {:else}
                <div class="grid h-full grid-cols-2 gap-gutter-md pb-gutter-md">
                  {#each row.items as message (message.id)}
                    <GalleryDocCard
                      {message}
                      chatName={chatNameFor(message)}
                      {selectionMode}
                      selected={selectedSet.has(message.id)}
                      {onactivate}
                    />
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</div>
