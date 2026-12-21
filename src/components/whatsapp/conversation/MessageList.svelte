<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { estimateMessageHeight, groupMessagesByDay } from '../../../scripts/conversation-logic';
  import { groupPhotoRuns } from '../../../scripts/conversation-media';
  import MessageBubble from './MessageBubble.svelte';

  interface Props {
    messages: Message[];
    chatName: string;
    typing?: boolean;
    loading?: boolean;
    loadError?: boolean;
    loadingOlder?: boolean;
    hasMore?: boolean;
    onretry?: () => void;
    onloadolder?: () => void;
    onreact: (message: Message, emoji: string) => void;
    onreply: (message: Message) => void;
    onstar: (message: Message) => void;
    readOnly?: boolean;
  }
  let {
    messages,
    chatName,
    typing = false,
    loading = false,
    loadError = false,
    loadingOlder = false,
    hasMore = false,
    onretry,
    onloadolder,
    onreact,
    onreply,
    onstar,
    readOnly = false,
  }: Props = $props();

  type Row =
    | { key: string; kind: 'day'; label: string }
    | { key: string; kind: 'message'; message: Message; group?: Message[] }
    | { key: string; kind: 'typing' };

  const OVERSCAN = 3;
  let now = $state(Math.floor(Date.now() / 1000));
  let scroller = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let atBottom = $state(true);
  let measured = $state<Record<string, number>>({});
  let pendingAnchor: { key: string; offset: number } | null = null;
  let olderPending = false;
  let initialised = false;

  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    for (const group of groupMessagesByDay(messages, now)) {
      out.push({ key: `day:${group.key}`, kind: 'day', label: group.label });
      for (const run of groupPhotoRuns(group.messages)) {
        const primary = run[run.length - 1];
        if (!primary) continue;
        out.push({
          key: run.length > 1 ? `photos:${run[0]?.id}:${primary.id}` : primary.id,
          kind: 'message',
          message: primary,
          group: run.length > 1 ? run : undefined,
        });
      }
    }
    if (typing && !readOnly) out.push({ key: 'typing', kind: 'typing' });
    return out;
  });

  const heights = $derived(
    rows.map((row) => {
      if (row.kind === 'day') return measured[row.key] ?? 48;
      if (row.kind === 'typing') return measured[row.key] ?? 44;
      if (row.group) return measured[row.key] ?? 250;
      return measured[row.key] ?? estimateMessageHeight(row.message);
    }),
  );

  const layout = $derived.by(() => {
    const out: number[] = [];
    let total = 0;
    for (const height of heights) {
      out.push(total);
      total += height;
    }
    return { out, total };
  });

  function findRow(offsets: readonly number[], y: number): number {
    let low = 0;
    let high = offsets.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((offsets[mid] ?? 0) <= y) low = mid + 1;
      else high = mid;
    }
    return Math.min(offsets.length - 1, Math.max(0, low - 1));
  }

  const range = $derived.by(() => {
    const count = rows.length;
    if (count === 0) return { start: 0, end: 0 };
    const start = Math.max(0, findRow(layout.out, scrollTop) - OVERSCAN);
    const end = Math.min(count, findRow(layout.out, scrollTop + viewportHeight) + 1 + OVERSCAN);
    return { start, end: Math.max(start, end) };
  });
  const visibleRows = $derived(rows.slice(range.start, range.end));
  const baseY = $derived(layout.out[range.start] ?? 0);

  function measure(node: HTMLElement, key: string) {
    const update = () => {
      const height = node.getBoundingClientRect().height;
      if (height > 0 && Math.abs((measured[key] ?? 0) - height) > 0.5) {
        measured = { ...measured, [key]: height };
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  function scrollToBottom(): void {
    const el = scroller;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    scrollTop = el.scrollTop;
    atBottom = true;
  }

  function loadOlder(): void {
    if (!hasMore || loadingOlder || olderPending || !scroller) return;
    const index = range.start;
    const row = rows[index];
    if (row) {
      pendingAnchor = { key: row.key, offset: (layout.out[index] ?? 0) - scrollTop };
    }
    olderPending = true;
    onloadolder?.();
  }

  function handleScroll(): void {
    const el = scroller;
    if (!el) return;
    scrollTop = el.scrollTop;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom = distance < 64;
    if (el.scrollTop < 96 && hasMore && !loadingOlder && !olderPending) loadOlder();
  }

  $effect(() => {
    const anchor = pendingAnchor;
    const offsets = layout.out;
    if (!anchor) return;
    const index = rows.findIndex((row) => row.key === anchor.key);
    if (index < 0) return;
    pendingAnchor = null;
    const el = scroller;
    if (!el) return;
    const target = Math.max(0, (offsets[index] ?? 0) - anchor.offset);
    el.scrollTop = target;
    scrollTop = target;
  });

  $effect(() => {
    if (!loadingOlder && olderPending) {
      olderPending = false;
      pendingAnchor = null;
    }
  });

  $effect(() => {
    const el = scroller;
    const total = layout.total;
    if (!el || rows.length === 0 || total <= 0) return;
    if (initialised && !atBottom) return;
    requestAnimationFrame(() => {
      const node = scroller;
      if (!node) return;
      node.scrollTop = node.scrollHeight;
      scrollTop = node.scrollTop;
      initialised = true;
    });
  });

  $effect(() => {
    const el = scroller;
    if (!el) return;
    viewportHeight = el.clientHeight;
    const observer = new ResizeObserver(() => {
      viewportHeight = el.clientHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  onMount(() => {
    const clock = setInterval(() => {
      now = Math.floor(Date.now() / 1000);
    }, 60_000);
    return () => clearInterval(clock);
  });
</script>

<div class="relative flex min-h-0 flex-1 flex-col">
  <div
    bind:this={scroller}
    role="log"
    aria-label="Mensajes"
    aria-live="polite"
    aria-busy={loading}
    onscroll={handleScroll}
    class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto px-gutter-xl py-gutter-md"
  >
    {#if rows.length === 0 && loading}
      <div
        role="status"
        aria-label="Cargando mensajes"
        class="flex flex-col gap-gutter-md py-gutter-sm"
      >
        {#each ['w-44', 'w-56', 'w-36', 'w-52', 'w-48'] as width, i (i)}
          <div class="flex {i % 2 === 0 ? 'justify-start' : 'justify-end'}">
            <div
              class="flex {width} max-w-[72%] flex-col gap-gutter-xs rounded-xl border
                border-glass-specular/70 bg-surface-container-lowest/55 p-gutter-md shadow-sm
                backdrop-blur-xl motion-safe:animate-pulse"
            >
              <span class="h-3 w-full rounded-full bg-surface-container-high"></span>
              <span class="h-3 w-2/3 rounded-full bg-surface-container-high/70"></span>
              <span class="mt-1 h-2 w-12 self-end rounded-full bg-surface-container-high/60"></span>
            </div>
          </div>
        {/each}
      </div>
    {:else if rows.length === 0 && loadError}
      <div role="alert" class="flex flex-col items-center gap-gutter-sm p-gutter-lg text-center">
        <p class="font-body text-body-sm text-error">No se pudieron cargar los mensajes</p>
        <button
          type="button"
          onclick={() => onretry?.()}
          class="rounded-full border border-glass-specular/80 bg-surface-container-lowest/70
            px-gutter-md py-gutter-xs font-label text-label-sm text-primary shadow-sm
            hover:bg-surface-container-high"
        >Reintentar</button>
      </div>
    {:else if rows.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        Aún no hay mensajes
      </p>
    {:else}
      {#if loadingOlder}
        <p class="pb-gutter-md text-center font-body text-body-sm text-on-surface-variant">
          Cargando mensajes anteriores…
        </p>
      {/if}
      <div class="relative w-full" style={`height: ${layout.total}px`}>
        <div
          class="absolute inset-x-0 flex flex-col"
          style={`transform: translateY(${baseY}px)`}
        >
          {#each visibleRows as row (row.key)}
            <div use:measure={row.key} class="shrink-0 pb-gutter-md">
              {#if row.kind === 'day'}
                <div class="flex justify-center">
                  <span
                    class="rounded-full border border-glass-specular/90
                      bg-surface-container-lowest/65 px-gutter-md py-gutter-xs font-label
                      text-label-sm text-on-surface shadow-sm backdrop-blur-xl"
                  >{row.label}</span>
                </div>
              {:else if row.kind === 'typing'}
                <div class="flex justify-start">
                  <div
                    class="inline-flex items-center gap-gutter-sm rounded-full border
                      border-glass-specular/85 bg-surface-container-lowest/60 px-gutter-md
                      py-gutter-xs shadow-sm backdrop-blur-xl"
                  >
                    <span class="flex items-center gap-1" aria-hidden="true">
                      <span class="h-1.5 w-1.5 rounded-full bg-primary"></span>
                      <span class="h-1.5 w-1.5 rounded-full bg-primary/70"></span>
                      <span class="h-1.5 w-1.5 rounded-full bg-primary/40"></span>
                    </span>
                    <span class="font-body text-body-sm text-on-surface-variant">
                      {chatName} está escribiendo…
                    </span>
                  </div>
                </div>
              {:else}
                <MessageBubble
                  message={row.message}
                  group={row.group}
                  onreact={(emoji) => onreact(row.message, emoji)}
                  onreply={onreply}
                  {onstar}
                  {readOnly}
                />
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
  {#if !atBottom && rows.length > 0}
    <button
      type="button"
      aria-label="Ir al final"
      title="Ir al final"
      onclick={scrollToBottom}
      class="absolute bottom-gutter-md right-gutter-lg z-20 inline-flex h-10 w-10 items-center
        justify-center rounded-full border border-glass-specular bg-primary text-on-primary
        shadow-md"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z" />
      </svg>
    </button>
  {/if}
</div>
