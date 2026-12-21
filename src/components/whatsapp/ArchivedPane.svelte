<script lang="ts">
  import type { Chat } from '../../types/wa';
  import archiveIcon from '../../assets/icons/archive.svg?raw';
  import {
    CHAT_OVERSCAN, CHAT_ROW_HEIGHT, computeVirtualWindow, paintedIndex,
    supportsOnlinePresence,
  } from '../../scripts/chats-logic';
  import ChatRow from './ChatRow.svelte';

  type PresenceMap = Record<string, { typing: boolean; online: boolean | null }>;

  interface Props {
    chats: Chat[];
    loaded?: boolean;
    now: number;
    openJid?: string | null;
    presence?: PresenceMap;
    onselect: (jid: string) => void;
    onback: () => void;
  }

  let {
    chats,
    loaded = true,
    now,
    openJid = null,
    presence = {},
    onselect,
    onback,
  }: Props = $props();

  const ICON = {
    back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  };

  let focusedJid = $state<string | null>(null);
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let scroller = $state<HTMLDivElement | null>(null);

  const focusedIndex = $derived(
    focusedJid ? chats.findIndex((chat) => chat.jid === focusedJid) : -1,
  );
  const win = $derived(computeVirtualWindow({
    scrollTop, viewportHeight, count: chats.length, overscan: CHAT_OVERSCAN,
  }));
  const visible = $derived(chats.slice(win.start, win.end));
  const paintedFocused = $derived(paintedIndex(focusedIndex, win));

  function openChat(jid: string): void {
    focusedJid = jid;
    onselect(jid);
    scroller?.focus({ preventScroll: true });
  }

  function focusRow(index: number): void {
    if (chats.length === 0) return;
    const next = Math.min(chats.length - 1, Math.max(0, index));
    focusedJid = chats[next]?.jid ?? null;
    const el = scroller;
    if (!el) return;
    const top = next * CHAT_ROW_HEIGHT;
    const bottom = top + CHAT_ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + viewportHeight) el.scrollTop = bottom - viewportHeight;
    scrollTop = el.scrollTop;
  }

  function handleKey(event: KeyboardEvent): void {
    if (chats.length === 0) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Home') focusRow(0);
      else if (event.key === 'End') focusRow(chats.length - 1);
      else if (focusedIndex < 0) focusRow(event.key === 'ArrowDown' ? 0 : chats.length - 1);
      else focusRow(focusedIndex + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && focusedIndex >= 0) {
      event.preventDefault();
      const target = chats[focusedIndex];
      if (target) openChat(target.jid);
    }
  }

  $effect(() => {
    if (focusedJid && !chats.some((chat) => chat.jid === focusedJid)) focusedJid = null;
  });

  $effect(() => {
    const element = scroller;
    if (!element) return;
    viewportHeight = element.clientHeight;
    const observer = new ResizeObserver(() => { viewportHeight = element.clientHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  });
</script>

<div class="flex min-h-0 flex-1 flex-col gap-gutter-md">
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <button
        type="button"
        aria-label="Volver a chats"
        title="Volver a chats"
        onclick={onback}
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
          border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface
          shadow-sm backdrop-blur-xl transition-all duration-state-change
          hover:bg-surface-container-lowest/90 active:scale-95"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.back} />
        </svg>
      </button>
      <h1 class="font-headline text-headline-lg text-on-surface">Archivados</h1>
    </div>
    <span
      class="shrink-0 rounded-full border border-glass-specular/80 bg-surface-container-lowest/60
        px-gutter-sm py-0.5 font-label text-label-sm tabular-nums text-primary shadow-sm"
      >{chats.length}</span
    >
  </header>

  <div
    class="flex items-center gap-gutter-sm rounded-xl border border-glass-specular/80
      bg-surface-container-lowest/55 p-gutter-md backdrop-blur-md"
  >
    <span
      class="inline-flex h-5 w-5 shrink-0 text-primary [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true">{@html archiveIcon}</span
    >
    <p class="font-body text-body-sm text-on-surface-variant">
      Estos chats permanecen silenciados cuando llegan mensajes nuevos.
    </p>
  </div>

  <div
    bind:this={scroller}
    role="listbox"
    aria-label="Chats archivados"
    tabindex="0"
    aria-activedescendant={paintedFocused !== null ? `archived-option-${paintedFocused}` : undefined}
    onscroll={() => { if (scroller) scrollTop = scroller.scrollTop; }}
    onkeydown={handleKey}
    class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto pr-0.5 focus-visible:outline-primary"
  >
    {#if !loaded && chats.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        Cargando chats…
      </p>
    {:else if chats.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        No hay chats archivados
      </p>
    {:else}
      <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
        <div class="absolute inset-x-0 flex flex-col"
          style={`transform: translateY(${win.offsetTop}px)`}>
          {#each visible as chat, index (chat.jid)}
            <div class="shrink-0 pb-gutter-xs" style={`height: ${CHAT_ROW_HEIGHT}px`}>
              <ChatRow
                {chat}
                active={openJid === chat.jid}
                focused={focusedJid === chat.jid}
                typing={presence[chat.jid]?.typing ?? false}
                online={supportsOnlinePresence(chat.kind)
                  ? (presence[chat.jid]?.online ?? null)
                  : null}
                {now}
                optionId={`archived-option-${win.start + index}`}
                onselect={openChat}
              />
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</div>
