<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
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
  import { staggerOnShow } from '../../ui/motion';

  interface Props {
    items: Message[];
    chats: Record<string, ChatMeta>;
    now: number;
    loading: boolean;
    hasMore: boolean;
    loadingMore: boolean;
    loadError: boolean;
    selectionMode: boolean;
    selectedIds: string[];
    title: string;
    onactivate: (message: Message) => void;
    onloadmore: () => void;
    onretry: () => void;
  }

  let {
    items,
    chats,
    now,
    loading,
    hasMore,
    loadingMore,
    loadError,
    selectionMode,
    selectedIds,
    title,
    onactivate,
    onloadmore,
    onretry,
  }: Props = $props();

  const LOAD_MORE_THRESHOLD_PX = 480;
  const RETRY_BUTTON = 'glass-button inline-flex min-h-9 items-center rounded-full px-gutter-lg '
    + 'py-gutter-xs font-label text-label-sm text-primary transition-colors '
    + 'duration-state-change focus-visible:outline-primary';

  let scroller = $state<HTMLDivElement | null>(null);
  let width = $state(780);
  let viewportHeight = $state(600);
  let scrollTop = $state(0);
  let lastKey = $state('');

  const columns = $derived(columnsForWidth(width));
  const rows = $derived(
    buildGalleryRows(items, columns, { partial: hasMore && items.length > 0 }),
  );
  const win = $derived(computeGalleryWindow(rows, scrollTop, viewportHeight));
  const visibleRows = $derived(rows.slice(win.start, win.end));
  const selectedSet = $derived(new Set(selectedIds));

  $effect(() => {
    // Al acercarse al final (o si el filtro aún no tiene elementos) pide la página siguiente.
    void rows.length;
    void scrollTop;
    void viewportHeight;
    if (!hasMore || loadingMore || loadError || loading) return;
    const el = scroller;
    if (!el || el.clientHeight === 0 || el.clientWidth === 0) return;
    if (items.length === 0) {
      onloadmore();
      return;
    }
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - LOAD_MORE_THRESHOLD_PX;
    if (atEnd) onloadmore();
  });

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
    data-window-corner
    class="glass-bar flex items-center justify-between gap-gutter-md border-b
      border-glass-specular/60 px-gutter-xl py-gutter-lg"
  >
    <div class="min-w-0" data-private>
      <div class="flex items-center gap-gutter-sm">
        <h2 class="truncate font-headline text-headline-md text-on-surface">{title}</h2>
      </div>
      <p class="truncate text-body-sm text-on-surface-variant">
        {loading
          ? 'Cargando archivos multimedia y documentos recientes'
          : `${items.length}${hasMore ? '+' : ''} archivos multimedia y documentos recientes`}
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

  <div use:smoothWheel
    bind:this={scroller}
    onscroll={() => {
      if (scroller) scrollTop = scroller.scrollTop;
    }}
    use:staggerOnShow={'.gallery-row .grid > *'}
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
    {:else if items.length === 0 && loadError}
      <div role="alert" class="flex flex-col items-center gap-gutter-sm py-section text-center">
        <p class="font-body text-body-sm text-error">No se pudieron cargar los archivos</p>
        <button type="button" onclick={onretry} class={RETRY_BUTTON}>Reintentar</button>
      </div>
    {:else if items.length === 0 && (loadingMore || hasMore)}
      <p role="status" class="py-section text-center font-body text-body-sm text-on-surface-variant">
        Cargando más…
      </p>
    {:else if items.length === 0}
      <p class="py-section text-center font-body text-body-sm text-on-surface-variant">
        No hay archivos que coincidan con el filtro
      </p>
    {:else}
      <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
        <div class="absolute inset-x-0" style={`transform: translateY(${win.offsetTop}px)`}>
          {#each visibleRows as row (row.key)}
            <div class="gallery-row" style={`height: ${row.height}px`}>
              {#if row.kind === 'month'}
                <div class="flex min-w-0 items-center justify-between gap-gutter-sm pb-gutter-sm" data-private>
                  <h3
                    class="min-w-0 max-w-[60%] shrink-0 truncate whitespace-nowrap font-title
                      text-title-lg text-on-surface">{row.label}</h3
                  >
                  <span
                    class="min-w-0 flex-1 truncate whitespace-nowrap text-right font-body
                      text-body-sm tabular-nums text-on-surface-variant"
                    title={row.meta}>{row.meta}</span
                  >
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
                <div class="flex min-w-0 items-center pb-gutter-sm" data-private>
                  <h3
                    class="min-w-0 truncate whitespace-nowrap font-title text-title-lg
                      text-on-surface">{row.label}</h3
                  >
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
      {#if loadingMore}
        <p
          role="status"
          aria-live="polite"
          class="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant"
        >
          Cargando más…
        </p>
      {:else if loadError}
        <div
          role="alert"
          class="flex flex-wrap items-center justify-center gap-gutter-sm py-gutter-lg text-center"
        >
          <p class="font-body text-body-sm text-error">No se pudieron cargar más archivos</p>
          <button type="button" onclick={onretry} class={RETRY_BUTTON}>Reintentar</button>
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .gallery-row {
    content-visibility: auto;
    contain-intrinsic-size: auto 196px;
  }
</style>
