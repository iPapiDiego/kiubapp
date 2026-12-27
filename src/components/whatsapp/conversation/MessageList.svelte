<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import type { Message, TypingPerson } from '../../../types/wa';
  import { measureKey, typingText } from '../../../scripts/group-authors';
  import { pickScrollAnchor, resolveAnchoredScrollTop } from '../../../scripts/conversation-logic';
  import { onMessageJump } from '../../../scripts/conversation-bus';
  import { buildConversationRows, type ConversationRow } from '../../../scripts/conversation-rows';
  import {
    currentTextScale,
    subscribeTextScale,
    textScaleFactor,
    type TextScale,
  } from '../../../scripts/text-scale';
  import { mediaMeasureVersion } from '../../../scripts/conversation-media-size.svelte';
  import {
    OLDER_TEXT, canRetryOlder, shouldShowOlderNotice, type OlderPhase,
  } from '../../../scripts/conversation-older';
  import {
    createMessageMotion, createTypingExit, enterOnce, type TypingPhase,
  } from '../../../scripts/message-motion';
  import { shiftSmoothWheel, smoothWheel } from '../../../scripts/smooth-wheel';
  import {
    layoutRows, measureRowHeights, rowKeys, virtualWindow,
  } from '../../../scripts/message-list-window';
  import { createMessageListScroll } from '../../../scripts/message-list-scroll.svelte';
  import MessagesSkeleton from './MessagesSkeleton.svelte';
  import MessageListRows from './MessageListRows.svelte';
  import MessageListOverlay from './MessageListOverlay.svelte';

  interface Props {
    chatJid: string;
    messages: Message[];
    chatName: string;
    typing?: boolean;
    /** Solo grupos: quién escribe. */
    typingBy?: TypingPerson[];
    loading?: boolean;
    loadError?: boolean;
    loadingOlder?: boolean;
    hasMore?: boolean;
    onretry?: () => void;
    onloadolder?: () => void;
    onretryolder?: () => void;
    olderPhase?: OlderPhase;
    onreact: (message: Message, emoji: string) => void;
    onreply: (message: Message) => void;
    onstar: (message: Message) => void;
    onretrymessage: (message: Message) => void;
    isRetrying: (message: Message) => boolean;
    onaround: (id: string) => Promise<boolean>;
    historical: boolean;
    onrecent: () => void;
    readOnly?: boolean;
    /** Alto que la barra de deshacer ocupa sobre el cuadro; se reserva al final. */
    bottomInset?: number;
  }
  let {
    chatJid,
    messages,
    chatName,
    typing = false,
    typingBy,
    loading = false,
    loadError = false,
    loadingOlder = false,
    hasMore = false,
    onretry,
    onloadolder,
    onretryolder,
    olderPhase = 'idle',
    onreact,
    onreply,
    onstar, onretrymessage, onaround, historical, onrecent, isRetrying,
    readOnly = false, bottomInset = 0,
  }: Props = $props();

  // Se conserva mientras la burbuja se despide, con la lista ya vacía.
  let typingLabel = $state('');
  let now = $state(Math.floor(Date.now() / 1000));
  let textScale = $state<TextScale>(currentTextScale());
  const scale = $derived(textScaleFactor(textScale));
  let scroller = $state<HTMLDivElement | null>(null);
  let bottomSpacer = $state<HTMLDivElement | null>(null);

  const motion = createMessageMotion();
  let typingPhase = $state<TypingPhase>('off');
  const typingExit = createTypingExit((phase) => { typingPhase = phase; });
  let typingChat = '';
  let incomingAt = 0;

  const scroll = createMessageListScroll({
    getChatJid: () => chatJid,
    getScroller: () => scroller,
    getRows: () => rows,
    getHeights: () => heights,
    getLayout: () => layout,
    loadingOlder: () => loadingOlder,
    hasMore: () => hasMore,
    olderPhase: () => olderPhase,
    onloadolder: () => onloadolder?.(),
    onaround: (id) => onaround(id),
    textScale: () => textScale,
    getBottomInset: () => bottomInset,
    getBottomSpacer: () => bottomSpacer,
  });

  // Antes de pintar: marca llegadas y retira «escribiendo…» en el mismo cuadro que el mensaje.
  $effect.pre(() => {
    const input = { chat: chatName, messages, loading, historical };
    const on = typing && !readOnly;
    const label = typingBy ? typingText(typingBy) : `${chatName.split(/\s+/)[0] || chatName} está escribiendo…`;
    untrack(() => {
      if (on) typingLabel = label;
      const incoming = motion.observe({ ...input, atBottom: scroll.atBottom, nowSeconds: Math.floor(Date.now() / 1000) });
      const switched = input.chat !== typingChat;
      typingChat = input.chat;
      if (incoming) incomingAt = Date.now();
      const instant = (!on && (switched || Date.now() - incomingAt < 300)) || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (typingExit.update(on, instant) && !switched && scroll.atBottom) motion.mark('typing');
    });
  });

  const rows = $derived(
    buildConversationRows(messages, now, typingPhase !== 'off') as ConversationRow[],
  );

  const heights = $derived.by(() => {
    mediaMeasureVersion();
    return measureRowHeights(rows, scroll.measured, scroll.viewportWidth, scale);
  });

  const layout = $derived(layoutRows(heights));

  const windowRange = $derived(virtualWindow({
    count: rows.length,
    offsets: layout.out,
    total: layout.total,
    positioned: scroll.positioned,
    scrollTop: scroll.scrollTop,
    viewportHeight: scroll.viewportHeight,
    overscan: scroll.overscan,
  }));
  const visibleRows = $derived(rows.slice(windowRange.start, windowRange.end));
  const baseY = $derived(windowRange.baseY);

  const measure = scroll.measure;

  $effect(() => {
    const offsets = layout.out;
    const el = scroller;
    if (!el || !scroll.initialised || scroll.atBottom) return;
    const anchor = scroll.anchor;
    if (!anchor) return;
    const keys = rowKeys(rows);
    const target = resolveAnchoredScrollTop(
      keys,
      offsets,
      anchor,
      el.scrollHeight - el.clientHeight,
    );
    if (target === null) {
      scroll.anchor = pickScrollAnchor(keys, offsets, el.scrollTop);
      return;
    }
    if (Math.abs(target - el.scrollTop) > 0.5) {
      shiftSmoothWheel(el, target - el.scrollTop);
      el.scrollTop = target;
      scroll.scrollTop = target;
    }
  });

  scroll.startEffects();

  onDestroy(() => {
    scroll.dispose();
    typingExit.dispose();
  });

  onMount(() => {
    const stopOverscan = scroll.expandOverscanSoon();
    const offJump = onMessageJump((id) => void scroll.jumpToMessage(id), chatJid);
    const stopScale = subscribeTextScale((value) => { textScale = value; });
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    return () => {
      stopOverscan();
      offJump();
      stopScale();
      stopClock();
    };
  });
</script>

<div use:enterOnce={'chat'} class="relative flex min-h-0 flex-1 flex-col">
  <div use:smoothWheel
    bind:this={scroller}
    role="log"
    aria-label="Mensajes"
    aria-live="polite"
    aria-busy={loading}
    onscroll={scroll.onScroll}
    class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto px-gutter-xl py-[6px]"
  >
    {#if rows.length === 0 && loading}
      <MessagesSkeleton />
    {:else if rows.length === 0 && loadError}
      <div role="alert" class="flex flex-col items-center gap-gutter-sm p-gutter-lg text-center">
        <p class="font-body text-body-sm text-error">No se pudieron cargar los mensajes</p>
        <button
          type="button"
          onclick={() => onretry?.()}
          class="glass-button rounded-full px-gutter-md py-gutter-xs font-label text-label-sm
            text-primary"
        >Reintentar</button>
      </div>
    {:else if rows.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        {olderPhase === 'no_anchor' ? OLDER_TEXT.no_anchor : 'Aún no hay mensajes'}
      </p>
    {:else}
      <!-- Hueco fijo para los avisos del historial: no pisan mensajes ni mueven el scroll. -->
      <div class="relative h-10">
        {#if rows.length > 0 && (loadingOlder || shouldShowOlderNotice(olderPhase))}
          <div
            role="status"
            aria-live="polite"
            class="pointer-events-none absolute inset-x-0 top-1 z-20 flex justify-center px-gutter-lg"
          >
            <span
              class="glass-chip pointer-events-auto inline-flex items-center gap-gutter-sm rounded-full
                px-gutter-md py-gutter-xs font-body text-body-sm text-on-surface-variant shadow-sm"
            >
              <span>
                {#if loadingOlder && olderPhase === 'idle'}
                  Cargando mensajes anteriores…
                {:else if olderPhase !== 'idle'}
                  {OLDER_TEXT[olderPhase]}
                {/if}
              </span>
              {#if olderPhase !== 'idle' && canRetryOlder(olderPhase)}
                <button
                  type="button"
                  onclick={() => onretryolder?.()}
                  class="rounded-full bg-primary px-gutter-sm py-0.5 font-label text-label-sm
                    text-on-primary shadow-sm"
                >Reintentar</button>
              {/if}
            </span>
          </div>
        {/if}
      </div>
      <MessageListRows
        rows={visibleRows}
        total={layout.total}
        {baseY}
        {measure}
        highlightKey={scroll.highlightKey}
        {motion}
        {typingLabel}
        {typingPhase}
        {onreact}
        {onreply}
        {onstar}
        {onretrymessage}
        {isRetrying}
        {readOnly}
      />
      <div
        bind:this={bottomSpacer}
        aria-hidden="true"
        class="message-list-inset shrink-0 {bottomInset <= 0 ? 'message-list-inset-ending' : ''}"
        style={`height: ${Math.max(0, bottomInset)}px`}
      ></div>
    {/if}
  </div>
  <MessageListOverlay
    notice={scroll.notice}
    historical={historical}
    atBottom={scroll.atBottom}
    hasRows={rows.length > 0}
    onrecent={onrecent}
    onbottom={scroll.scrollToBottom}
  />
</div>

<style>
  :global(.quote-jump-highlight) {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
    animation: quote-jump-pulse 1.5s ease-out;
  }

  @keyframes quote-jump-pulse {
    0%,
    75% {
      outline-color: var(--color-primary);
    }
    100% {
      outline-color: transparent;
    }
  }

  /* Al aparecer se reserva en el acto; al desaparecer el hueco se recoge sin salto. */
  .message-list-inset-ending {
    transition: height 180ms ease;
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.quote-jump-highlight) {
      animation: none;
    }

    .message-list-inset-ending {
      transition: none;
    }
  }
</style>
