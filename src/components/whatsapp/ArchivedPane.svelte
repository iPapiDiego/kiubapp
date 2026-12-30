<script lang="ts">
  import { smoothWheel } from '../../scripts/smooth-wheel';
  import { onMount, untrack } from 'svelte';
  import type { Chat, TypingPerson } from '../../types/wa';
  import { statusPresence } from '../../scripts/status-presence.svelte';
  import {
    CHAT_OVERSCAN, computeVirtualWindow, observeVirtualViewport, paintedIndex, supportsOnlinePresence,
  } from '../../scripts/chats-logic';
  import { chatRowHeight, currentTextScale, subscribeTextScale, type TextScale } from '../../scripts/text-scale';
  import ChatRow from './ChatRow.svelte';
  import Icon from '../ui/Icon.svelte';
  import { rowMotion } from '../../scripts/list-motion';

  type PresenceMap = Record<string, { typing: boolean; typing_by?: TypingPerson[]; online: boolean | null }>;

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

  let focusedJid = $state<string | null>(null);
  let scrollTop = $state(0);
  let viewportHeight = $state(600);
  let scroller = $state<HTMLDivElement | null>(null);
  let sectionActive = true;
  let restoringScroll = false;
  let textScale = $state<TextScale>(currentTextScale());

  const rowHeight = $derived(chatRowHeight(textScale));
  const focusedIndex = $derived(
    focusedJid ? chats.findIndex((chat) => chat.jid === focusedJid) : -1,
  );
  const win = $derived(computeVirtualWindow({
    scrollTop, viewportHeight, count: chats.length, rowHeight, overscan: CHAT_OVERSCAN,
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
    const top = next * rowHeight;
    const bottom = top + rowHeight;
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
      scroller?.focus({ preventScroll: true });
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
    return untrack(() => observeVirtualViewport(element, () => scrollTop,
      (value) => { scrollTop = value; }, (value) => { viewportHeight = value; }));
  });

  $effect(() => {
    const stop = subscribeTextScale((scale) => { textScale = scale; });
    return stop;
  });

  onMount(() => {
    statusPresence.start();
    const onView = (event: Event): void => {
      const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
      sectionActive = detail?.section === 'chats' && detail?.panel === 'whatsapp';
      if (!sectionActive) restoringScroll = true;
      if (sectionActive) requestAnimationFrame(() => {
        if (!sectionActive) return;
        if (!scroller?.clientHeight) { restoringScroll = false; return; }
        scroller.scrollTop = scrollTop;
        scrollTop = scroller.scrollTop;
        restoringScroll = false;
      });
    };
    window.addEventListener('shell-view-changed', onView);
    return () => { sectionActive = false; window.removeEventListener('shell-view-changed', onView); };
  });
</script>

<div class="motion-section-enter flex min-h-0 flex-1 flex-col gap-gutter-md">
  <header data-window-title class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <button
        type="button"
        aria-label="Volver a chats"
        title="Volver a chats"
        onclick={onback}
        class="glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center
          rounded-full text-on-surface transition-all duration-state-change active:scale-95"
      >
        <Icon name="arrow_back" class="h-5 w-5" />
      </button>
      <h1 class="font-headline text-headline-lg text-on-surface">Archivados</h1>
    </div>
    <span
      data-private
      class="shrink-0 rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:60%]
        px-gutter-sm py-0.5 font-label text-label-sm tabular-nums text-primary shadow-sm"
      >{chats.length}</span
    >
  </header>

  <div class="glass-card flex items-center gap-gutter-sm rounded-xl p-gutter-md">
    <Icon name="archive" class="h-5 w-5 text-primary" />
    <p class="font-body text-body-sm text-on-surface-variant">
      Estos chats permanecen silenciados cuando llegan mensajes nuevos.
    </p>
  </div>

  <div use:smoothWheel
    bind:this={scroller}
    role="listbox"
    aria-label="Chats archivados"
    tabindex="0"
    aria-activedescendant={paintedFocused !== null ? `archived-option-${paintedFocused}` : undefined}
    onscroll={() => { if (sectionActive && !restoringScroll && scroller?.clientHeight) scrollTop = scroller.scrollTop; }}
    onkeydown={handleKey}
    class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto pr-0.5 outline-none"
  >
    {#if !loaded && chats.length === 0}
      <div class="motion-skeleton" role="status"><span class="sr-only">Cargando chats…</span></div>
    {:else if chats.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        No hay chats archivados
      </p>
    {:else}
      <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
        <div class="absolute inset-x-0 flex flex-col"
          style={`transform: translateY(${win.offsetTop}px)`}
          use:rowMotion={{ chats, start: win.start, end: win.end, rowHeight, context: 'archived' }}>
          {#each visible as chat, index (chat.jid)}
            <div class="shrink-0" style={`height: ${rowHeight}px`} data-jid={chat.jid}>
              <ChatRow
                {chat}
                active={openJid === chat.jid}
                focused={focusedJid === chat.jid}
                typing={presence[chat.jid]?.typing ?? false}
                typingBy={presence[chat.jid]?.typing_by}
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
