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
  import Icon from '../../ui/Icon.svelte';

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

<div class="glass-main flex h-full min-h-0 min-w-0 flex-col">
  <header
    class="flex items-center justify-between gap-gutter-md border-b border-glass-specular/60
      bg-surface-container-lowest/55 px-gutter-xl py-gutter-lg backdrop-blur-xl"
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
        class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full
          text-primary"
      >
        <Icon name="grid_view" class="h-[18px] w-[18px]" />
      </span>
      <span
        role="img"
        aria-label="Ordenado por fecha, más recientes primero"
        class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full
          text-on-surface"
      >
        <Icon name="sort" class="h-[18px] w-[18px]" />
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
