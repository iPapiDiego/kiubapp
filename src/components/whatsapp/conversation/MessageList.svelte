<script lang="ts">
  import { cancelSmoothWheel, shiftSmoothWheel, smoothWheel, smoothWheelTarget } from '../../../scripts/smooth-wheel';
  import { isLinux, perFrame } from '../../../scripts/linux-lite';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import type { Message, TypingPerson } from '../../../types/wa';
  import { createRowSizes } from '../../../scripts/conversation-row-sizes';
  import {
    lastViewport, rememberViewport, saveHeights, savedHeights,
  } from '../../../scripts/conversation-heights';
  import { measureKey, stableAnchor, typingText } from '../../../scripts/group-authors';
  import { onMessageJump } from '../../../scripts/conversation-bus';
  import { centeredScrollTop, findMessageRow } from '../../../scripts/conversation-jump';
  import { createJumpFeedback } from '../../../scripts/conversation-jump-feedback.svelte';
  import {
    pickScrollAnchor,
    resolveAnchoredScrollTop,
    type ScrollAnchor,
  } from '../../../scripts/conversation-logic';
  import {
    buildConversationRows,
    estimateRowHeight,
    type ConversationRow,
  } from '../../../scripts/conversation-rows';
  import {
    currentTextScale,
    subscribeTextScale,
    textScaleFactor,
    type TextScale,
  } from '../../../scripts/text-scale';
  import { mediaMeasureVersion } from '../../../scripts/conversation-media-size.svelte';
  import {
    OLDER_TEXT, canAskPhoneOlder, canRetryOlder, shouldShowOlderNotice, type OlderPhase,
  } from '../../../scripts/conversation-older';
  import {
    createMessageMotion, createTypingExit, enterOnce, enterRow, popButton, type TypingPhase,
  } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';
  import MessageRow from './MessageRow.svelte';
  import TypingRow from './TypingRow.svelte';
  import CallRow from './CallRow.svelte';
  import MessagesSkeleton from './MessagesSkeleton.svelte';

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
    readOnly = false,
  }: Props = $props();

  // Apertura abajo, margen diferido y alturas recordadas: solo Linux; macOS abre como siempre.
  const LINUX = isLinux();
  const OVERSCAN = LINUX ? 6 : 3;
  const onScroll = perFrame(() => handleScroll());
  const LOAD_OLDER_MARGIN = 1;
  // Se conserva mientras la burbuja se despide, con la lista ya vacía.
  let typingLabel = $state('');
  let now = $state(Math.floor(Date.now() / 1000));
  let textScale = $state<TextScale>(currentTextScale());
  const scale = $derived(textScaleFactor(textScale));
  let scroller = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  // Hasta colocar el desplazamiento se pintan las filas del final, que es donde se abre.
  let positioned = $state(!LINUX);
  const start = LINUX ? lastViewport() : { width: 720, height: 600 };
  let viewportHeight = $state(start.height);
  let viewportWidth = $state(start.width);
  // El primer fotograma del chat lleva solo lo visible; el margen llega en el siguiente hueco.
  let overscan = $state(LINUX ? 0 : OVERSCAN);
  let atBottom = $state(true);
  // Cada lista es de un solo chat (`{#key}`): sus alturas se recuperan y se guardan al salir.
  const jid = untrack(() => chatJid);
  const openScale = textScaleFactor(currentTextScale());
  const measured = new SvelteMap<string, number>(LINUX ? savedHeights(jid, start.width, openScale) : []);
  let scrollAnchor: ScrollAnchor | null = null;
  let olderPending = false;
  let initialised = false;
  const jumpFeedback = createJumpFeedback();

  const motion = createMessageMotion();
  let typingPhase = $state<TypingPhase>('off');
  const typingExit = createTypingExit((phase) => { typingPhase = phase; });
  let typingChat = '';
  let incomingAt = 0;

  // Antes de pintar: marca llegadas y retira «escribiendo…» en el mismo cuadro que el mensaje.
  $effect.pre(() => {
    const input = { chat: chatName, messages, loading, historical };
    const on = typing && !readOnly;
    const label = typingBy ? typingText(typingBy) : `${chatName.split(/\s+/)[0] || chatName} está escribiendo…`;
    untrack(() => {
      if (on) typingLabel = label;
      const incoming = motion.observe({ ...input, atBottom, nowSeconds: Math.floor(Date.now() / 1000) });
      const switched = input.chat !== typingChat;
      typingChat = input.chat;
      if (incoming) incomingAt = Date.now();
      const instant = (!on && (switched || Date.now() - incomingAt < 300)) || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (typingExit.update(on, instant) && !switched && atBottom) motion.mark('typing');
    });
  });

  const rows = $derived(
    buildConversationRows(messages, now, typingPhase !== 'off') as ConversationRow[],
  );

  const heights = $derived.by(() => {
    mediaMeasureVersion();
    return rows.map((row) => {
      const known = measured.get(measureKey(row));
      return known !== undefined ? known : estimateRowHeight(row, viewportWidth, scale);
    });
  });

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
    const top = positioned ? scrollTop : Math.max(0, layout.total - viewportHeight);
    const start = Math.max(0, findRow(layout.out, top) - overscan);
    const end = Math.min(count, findRow(layout.out, top + viewportHeight) + 1 + overscan);
    return { start, end: Math.max(start, end) };
  });
  const visibleRows = $derived(rows.slice(range.start, range.end));
  const baseY = $derived(layout.out[range.start] ?? 0);

  const rowSizes = createRowSizes(measured, () => { if (initialised && atBottom) scrollToBottom(); });
  const measure = rowSizes.measure;

  function rowKeys(): string[] {
    return rows.map((row) => row.key);
  }

  /** Alto del hueco de avisos (`h-10`) que precede a las filas. */
  const OLDER_SLOT_PX = 40;

  async function jumpToMessage(id: string): Promise<void> {
    const el = scroller;
    let index = findMessageRow(rows, id);
    jumpFeedback.clearHighlight();
    if (index < 0 && await onaround(id)) { await tick(); index = findMessageRow(rows, id); }
    if (index < 0 || !el) {
      jumpFeedback.showNotice();
      return;
    }
    const row = rows[index];
    if (!row) {
      jumpFeedback.showNotice();
      return;
    }
    const height = heights[index] ?? 0;
    const offset = layout.out[index] ?? 0;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = centeredScrollTop(offset + OLDER_SLOT_PX, height, el.clientHeight, maxScroll);
    cancelSmoothWheel(el);
    el.scrollTop = target;
    const actual = el.scrollTop;
    scrollTop = actual;
    atBottom = el.scrollHeight - actual - el.clientHeight < 64;
    scrollAnchor = { key: row.key, offset: offset - actual };
    await jumpFeedback.highlight(row.key, el);
  }

  function scrollToBottom(): void {
    const el = scroller;
    if (!el) return;
    scrollAnchor = null;
    cancelSmoothWheel(el);
    el.scrollTop = el.scrollHeight;
    scrollTop = el.scrollTop;
    atBottom = true;
  }

  function loadOlder(): void {
    if (!canAskPhoneOlder(olderPhase, hasMore) || loadingOlder || olderPending || !scroller) return;
    const top = scroller.scrollTop;
    scrollAnchor = stableAnchor(rows, layout.out, top, pickScrollAnchor(rowKeys(), layout.out, top)) ?? scrollAnchor;
    olderPending = true;
    onloadolder?.();
  }

  function handleScroll(): void {
    const el = scroller;
    if (!el) return;
    scrollTop = el.scrollTop;
    const distance = el.scrollHeight - (smoothWheelTarget(el) ?? el.scrollTop) - el.clientHeight;
    atBottom = distance < 64;
    scrollAnchor = atBottom
      ? null
      : stableAnchor(rows, layout.out, el.scrollTop, pickScrollAnchor(rowKeys(), layout.out, el.scrollTop));
    const threshold = Math.max(96, el.clientHeight * LOAD_OLDER_MARGIN);
    if (
      canAskPhoneOlder(olderPhase, hasMore) && !loadingOlder && !olderPending &&
      olderPhase !== 'requesting' &&
      el.scrollTop < threshold && (!atBottom || el.scrollTop <= 0)
    ) {
      loadOlder();
    }
  }

  $effect(() => {
    const offsets = layout.out;
    const el = scroller;
    if (!el || !initialised || atBottom) return;
    const anchor = scrollAnchor;
    if (!anchor) return;
    const keys = rowKeys();
    const target = resolveAnchoredScrollTop(
      keys,
      offsets,
      anchor,
      el.scrollHeight - el.clientHeight,
    );
    if (target === null) {
      scrollAnchor = pickScrollAnchor(keys, offsets, el.scrollTop);
      return;
    }
    if (Math.abs(target - el.scrollTop) > 0.5) {
      shiftSmoothWheel(el, target - el.scrollTop);
      el.scrollTop = target;
      scrollTop = target;
    }
  });

  $effect(() => {
    if (!loadingOlder && olderPending) olderPending = false;
  });

  $effect(() => {
    const el = scroller;
    const total = layout.total;
    if (!el || rows.length === 0 || total <= 0) return;
    if (initialised && !atBottom) return;
    // Ya, para que entrada y desplazamiento salgan en el mismo cuadro; y otra vez al siguiente.
    if (initialised) scrollToBottom();
    // Primer pintado ya abajo, sin leer el diseño: el navegador recorta al máximo.
    else if (LINUX) el.scrollTop = 1e7;
    requestAnimationFrame(() => {
      const node = scroller;
      if (!node) return;
      node.scrollTop = node.scrollHeight;
      scrollTop = node.scrollTop;
      initialised = true;
      positioned = true;
    });
  });

  $effect(() => {
    const el = scroller;
    if (!el) return;
    viewportHeight = el.clientHeight;
    viewportWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      viewportHeight = el.clientHeight;
      viewportWidth = el.clientWidth;
      rememberViewport(viewportWidth, viewportHeight);
      // La bandeja o la respuesta encogen el área: quien estaba al final sigue al final.
      if (initialised && atBottom) {
        el.scrollTop = el.scrollHeight;
        scrollTop = el.scrollTop;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  });

  onDestroy(() => {
    if (LINUX) saveHeights(jid, viewportWidth, textScaleFactor(textScale), measured);
    rowSizes.dispose();
    jumpFeedback.dispose();
    typingExit.dispose();
  });

  onMount(() => {
    let fill: ReturnType<typeof setTimeout> | undefined;
    const frame = LINUX ? requestAnimationFrame(() => { fill = setTimeout(() => { overscan = OVERSCAN; }, 0); }) : 0;
    const offJump = onMessageJump((id) => void jumpToMessage(id));
    const stopScale = subscribeTextScale((value) => { textScale = value; });
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(fill);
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
    onscroll={onScroll}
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
      <div class="relative w-full" style={`height: ${layout.total}px`}>
        <div
          class="absolute inset-x-0 flex flex-col"
          style={`transform: translateY(${baseY}px)`}
        >
          {#each visibleRows as row (row.key)}
            <div
              use:measure={measureKey(row)}
              data-jump-target={jumpFeedback.highlightKey === row.key ? 'true' : undefined}
              class="shrink-0 pb-[4px]"
            >
              {#if row.kind === 'day'}
                <div class="flex justify-center">
                  <span
                    class="glass-chip rounded-full px-gutter-md py-gutter-xs font-label
                      text-label-sm text-on-surface"
                  >{row.label}</span>
                </div>
              {:else if row.kind === 'typing'}
                <div use:enterRow={{ take: () => motion.take(['typing']), className: 'msg-enter-in' }}>
                  <TypingRow text={typingLabel} leaving={typingPhase === 'leaving'} />
                </div>
              {:else if row.kind === 'call'}
                <CallRow call={row.call} />
              {:else}
                <MessageRow
                  {row}
                  take={() => motion.enter((row.group ?? [row.message]).map((item) => item.id))}
                  {onreact}
                  {onreply}
                  {onstar}
                  onretry={onretrymessage}
                  retrying={isRetrying(row.message)}
                  {readOnly}
                />
              {/if}
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
  {#if jumpFeedback.notice}
    <p
      role="status"
      class="pointer-events-none absolute inset-x-0 bottom-gutter-xl z-30 flex justify-center
        px-gutter-lg"
    >
      <span
        class="glass-chip rounded-full px-gutter-md py-gutter-xs font-body text-body-sm
          text-on-surface shadow-sm"
      >{jumpFeedback.notice}</span>
    </p>
  {/if}
  {#if historical}
    <button type="button" onclick={onrecent} class="absolute bottom-gutter-md right-gutter-lg z-20 min-h-9 rounded-full bg-primary px-4 text-on-primary shadow-md focus-visible:outline-2 focus-visible:outline-primary">Ir a los mensajes recientes</button>
  {:else if !atBottom && rows.length > 0}
    <button
      type="button"
      aria-label="Ir al final"
      title="Ir al final"
      onclick={scrollToBottom} transition:popButton
      class="absolute bottom-gutter-md right-gutter-lg z-20 inline-flex h-10 w-10
        items-center justify-center rounded-full border border-glass-specular bg-primary
        text-on-primary shadow-md"
    >
      <Icon name="arrow_upward" class="h-5 w-5 rotate-180" />
    </button>
  {/if}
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

  @media (prefers-reduced-motion: reduce) {
    :global(.quote-jump-highlight) {
      animation: none;
    }
  }
</style>
