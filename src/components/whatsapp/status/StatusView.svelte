<script lang="ts">
  import { onMount } from 'svelte';
  import type { WaStatusGroup } from '../../../types/wa';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    STATUS_ITEM_MS, advanceStatusPosition, clampStatusIndex, countNewStatuses,
    initialStatusIndex, resolveStatusSelection, splitStatusGroups, statusPostError,
    statusProgress, statusReplyError, statusShouldAdvance, statusShouldMarkSeen,
    statusSlideDurationMs, statusTimerActive, statusViewerCanRun, statusViewerPaused,
    keepViewed, type StatusContentPhase, type StatusViewerGate,
  } from '../../../scripts/status-logic';
  import { handleStatusKey } from '../../../scripts/status-keys';
  import { StatusReplyDrafts } from '../../../scripts/status-reply-drafts';
  import { markStatusSeen, onStatusUpdate, loadStatuses } from '../../../scripts/f5-data';
  import { publishTextStatus, sendStatusReplyText } from '../../../scripts/status-actions';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import { observeStatusViewerGate } from '../../../scripts/status-viewer-gate';
  import { clearMediaCaches, isShellReady } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import { createStatusMedia } from '../../../scripts/status-media.svelte';
  import { statusPresence } from '../../../scripts/status-presence.svelte';
  import {
    clearStatusChatOrigin, currentStatusChatOrigin, leaveStatusForChat,
    subscribeStatusChatOrigin, type StatusOpenRequest,
  } from '../../../scripts/status-open';
  import StatusListPane from './StatusListPane.svelte';
  import StatusViewer from './StatusViewer.svelte';
  import StatusComposer from './StatusComposer.svelte';
  import StatusBackButton from './StatusBackButton.svelte';

  const native = isTauriRuntime();
  let groups = $state<WaStatusGroup[]>([]);
  let loading = $state(true), error = $state('');
  let selectedJid = $state<string | null>(null), activeIndex = $state(0);
  let paused = $state(false), elapsed = $state(0);
  let now = $state(Math.floor(Date.now() / 1000));
  let replyText = $state(''), replyStatus = $state(''), sending = $state(false);
  let composerOpen = $state(false), composerBusy = $state(false);
  let composerError = $state(''), composerFeedback = $state(''), notice = $state('');
  let chatOrigin = $state<StatusOpenRequest | null>(null);
  let autoplayPending = $state(false);
  let gate = $state<StatusViewerGate>({
    sectionVisible: false,
    windowVisible: false,
    windowFocused: false,
    appLocked: true,
  });
  const viewerActive = $derived(statusViewerCanRun(gate));
  let alive = false;
  let loadSeq = 0;
  const split = $derived(splitStatusGroups(groups));
  const recent = $derived(split.recent);
  const viewed = $derived(split.viewed);
  const order = $derived([...split.own, ...recent, ...viewed]);
  const newCount = $derived(countNewStatuses(groups));
  const selectedGroup = $derived(
    selectedJid ? order.find((group) => group.jid === selectedJid) ?? null : null,
  );
  const items = $derived(selectedGroup?.items ?? []);
  const activeIndexSafe = $derived(clampStatusIndex(activeIndex, items.length));
  const currentItem = $derived(items[activeIndexSafe] ?? null);
  const currentSlideKey = $derived(
    selectedGroup && currentItem ? `${selectedGroup.jid}:${currentItem.id}` : '',
  );
  const media = createStatusMedia({
    native,
    appLocked: () => gate.appLocked,
    viewerActive: () => viewerActive,
    groupJid: () => selectedGroup?.jid ?? null,
    item: () => currentItem,
    items: () => items,
    activeIndex: () => activeIndexSafe,
    slideKey: () => currentSlideKey,
  });
  const contentPhase = $derived<StatusContentPhase>(
    !currentItem
      ? 'loading'
      : currentItem.kind === 'text'
        ? 'ready'
        : media.phaseKey === currentSlideKey
          ? media.phase
          : 'loading',
  );
  const videoDriven = $derived(native && currentItem?.kind === 'video');
  const slideDurationMs = $derived(
    currentItem
      ? statusSlideDurationMs({
          item: currentItem,
          videoDriven,
          videoDurationMs: media.videoDuration,
        })
      : 0,
  );
  const progress = $derived(statusProgress(videoDriven ? media.videoTime : elapsed, slideDurationMs));
  let lastKey = '';
  let initialIndexToken = 0;
  const seen = new Set<string>();
  const replyDrafts = new StatusReplyDrafts();
  function resetSlideClock(): void {
    elapsed = 0;
    media.resetClock();
  }

  function markVideoEnded(key: string): void {
    if (key !== currentSlideKey || !viewerActive || paused) return;
    if (replyText.trim() !== '') return;
    advance(1);
  }

  // Abierto desde un chat: espera a que carguen los datos y no salta a otra persona.
  $effect(() => {
    const next = resolveStatusSelection(
      selectedJid,
      order.map((group) => group.jid),
      !native,
      chatOrigin?.jid ?? null,
    );
    if (next === selectedJid) return;
    selectedJid = next;
    activeIndex = 0;
    paused = true;
    resetSlideClock();
  });
  $effect(() => {
    const origin = chatOrigin;
    if (!origin) {
      autoplayPending = false;
      return;
    }
    selectedJid = origin.jid;
    activeIndex = 0;
    paused = true;
    autoplayPending = true;
    resetSlideClock();
  });
  // Abierto desde un chat: primer estado sin ver de esa persona, una sola vez por apertura.
  $effect(() => {
    const origin = chatOrigin;
    const group = selectedGroup;
    if (!origin || loading || !group || group.jid !== origin.jid) return;
    if (initialIndexToken === origin.token) return;
    initialIndexToken = origin.token;
    activeIndex = initialStatusIndex(group.items);
  });
  // La reproducción arranca sola solo cuando el visor ya está a la vista.
  $effect(() => {
    const origin = chatOrigin;
    if (!origin || !autoplayPending) return;
    if (loading || !viewerActive || !selectedGroup || !currentItem) return;
    autoplayPending = false;
    paused = false;
  });
  $effect(() => {
    if (statusViewerPaused(paused, gate) && !paused) paused = true;
  });
  $effect(() => {
    const key = currentSlideKey;
    if (!key) {
      lastKey = '';
      return;
    }
    if (key === lastKey) return;
    const previous = lastKey;
    lastKey = key;
    resetSlideClock();
    replyDrafts.save(previous, replyText);
    replyText = replyDrafts.get(key);
    replyStatus = '';
  });
  $effect(() => {
    const group = selectedGroup;
    const item = currentItem;
    if (!group || !item || item.viewed) return;
    if (!statusShouldMarkSeen(gate, contentPhase, paused)) return;
    const key = `${group.jid}:${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    groups = groups.map((entry) =>
      entry.jid === group.jid
        ? {
            ...entry,
            items: entry.items.map((it) => (it.id === item.id ? { ...it, viewed: true } : it)),
          }
        : entry,
    );
    statusPresence.markViewed(group.jid, item.id);
    void markStatusSeen(group.jid, item.id).catch(() => {});
  });
  $effect(() => {
    const item = currentItem;
    if (!item) return;
    const driven = native && item.kind === 'video';
    const videoDurationMs = media.videoDuration;
    if (!statusTimerActive({
      gate,
      paused,
      phase: contentPhase,
      composerOpen,
      replyDraft: replyText.trim() !== '',
      item,
      videoDriven: driven,
      videoDurationMs,
    })) return;
    if (driven) return;
    const duration = statusSlideDurationMs({ item, videoDriven: driven, videoDurationMs });
    if (duration <= 0) return;
    const timer = setInterval(() => {
      if (replyText.trim() !== '') return;
      elapsed += 100;
      if (statusShouldAdvance(elapsed, duration)) {
        elapsed = 0;
        advance(1);
      }
    }, 100);
    return () => clearInterval(timer);
  });
  $effect(() => media.syncMedia());
  $effect(() => media.syncPreload(contentPhase));
  function resetStatusView(): void {
    loadSeq += 1;
    groups = [];
    loading = true; error = '';
    selectedJid = null; activeIndex = 0;
    paused = true; elapsed = 0;
    replyText = ''; replyStatus = ''; sending = false;
    composerOpen = false; composerBusy = false;
    composerError = ''; composerFeedback = ''; notice = '';
    seen.clear();
    replyDrafts.clear();
    lastKey = '';
    initialIndexToken = 0;
    autoplayPending = false;
    clearStatusChatOrigin();
    chatOrigin = null;
    media.reset();
  }
  function loadStatusList(force: boolean): Promise<void> {
    if (!alive) return Promise.resolve();
    const generation = accountGeneration();
    const seq = ++loadSeq;
    return retryUntil(() => loadStatuses(force), {
      isCancelled: () => !alive || seq !== loadSeq || generation !== accountGeneration()
        || !isShellReady(),
    })
      .then((list) => {
        if (!alive || seq !== loadSeq || generation !== accountGeneration()) return;
        groups = keepViewed(list, seen);
        error = '';
      })
      .catch(() => {
        // Cancelado por bloqueo o cambio de cuenta: se recargará al volver.
      })
      .finally(() => {
        if (
          alive && seq === loadSeq && generation === accountGeneration() && isShellReady()
        ) {
          loading = false;
        }
      });
  }
  onMount(() => {
    alive = true;
    const initialOrigin = currentStatusChatOrigin();
    if (initialOrigin) chatOrigin = initialOrigin;
    const stopOrigin = subscribeStatusChatOrigin((request) => {
      chatOrigin = request;
    });
    const stopGate = observeStatusViewerGate((next) => {
      gate = next;
    });
    const life = watchSectionData({
      section: 'status',
      release: resetStatusView,
      unload: () => {
        loadSeq += 1;
        groups = [];
        loading = true;
        media.clearRequests();
      },
      // Un estado elegido es el visor abierto.
      busy: () => selectedJid !== null || composerOpen || composerBusy || sending
        || replyText.trim() !== '',
      restore: () => loadStatusList(false),
    });
    const stopAccount = onAccountChange((change) => {
      if (!alive) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        resetStatusView();
        return;
      }
      if (isShellReady() && !life.isReleased()) void loadStatusList(true);
    });
    if (isShellReady()) void loadStatusList(false);
    const stopUpdates = onStatusUpdate(() => {
      if (!alive || life.isReleased()) return;
      const state = document.documentElement.dataset.waState;
      if (state && state !== 'connected') return;
      void loadStatusList(true);
    });
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    return () => {
      alive = false;
      stopOrigin();
      stopGate();
      life.stop();
      stopAccount();
      stopUpdates();
      stopClock();
      media.dispose();
    };
  });
  function selectGroup(jid: string): void {
    if (chatOrigin) clearStatusChatOrigin();
    selectedJid = jid;
    activeIndex = 0;
    paused = !viewerActive;
    resetSlideClock();
  }
  function returnToChat(): void {
    replyDrafts.save(currentSlideKey, replyText);
    autoplayPending = false;
    paused = true;
    leaveStatusForChat();
  }
  function advance(delta: number): void {
    const group = selectedGroup;
    if (!group || replyText.trim() !== '') return;
    const next = advanceStatusPosition(
      order, group.jid, activeIndexSafe, delta, chatOrigin !== null,
    );
    if (!next) return;
    if (next.ended) {
      if (chatOrigin) {
        returnToChat();
        return;
      }
      paused = true;
      elapsed = STATUS_ITEM_MS;
      return;
    }
    selectedJid = next.jid;
    activeIndex = next.index;
    resetSlideClock();
  }
  function handleKey(event: KeyboardEvent): void {
    const options = {
      event, composerOpen, viewerActive, chatOrigin: chatOrigin !== null,
      onReturn: returnToChat, onAdvance: advance,
      onTogglePause: () => { paused = !paused; },
    };
    if (event.key === 'Escape' && chatOrigin) {
      // handleStatusKey decide si solo suelta el foco de la respuesta o vuelve al chat.
      handleStatusKey(options);
      return;
    }
    handleStatusKey(options);
  }
  async function sendReply(text: string): Promise<void> {
    const group = selectedGroup;
    const item = currentItem;
    if (!group || !item || sending) return;
    const validation = statusReplyError(text);
    if (validation) {
      replyStatus = validation;
      return;
    }
    const generation = accountGeneration();
    sending = true;
    replyStatus = '';
    const result = await sendStatusReplyText({ jid: group.jid, id: item.id, text });
    if (generation !== accountGeneration()) return;
    sending = false;
    replyStatus = result.message;
    if (result.kind === 'ok') {
      replyDrafts.delete(currentSlideKey);
      replyText = '';
    }
  }
  async function publish(text: string, background: string): Promise<void> {
    composerBusy = true;
    composerError = '';
    composerFeedback = '';
    const validation = statusPostError(text);
    if (validation) {
      composerError = validation;
      composerBusy = false;
      return;
    }
    const generation = accountGeneration();
    const result = await publishTextStatus({ text, background });
    if (generation !== accountGeneration()) return;
    composerBusy = false;
    if (result.kind === 'ok') {
      composerOpen = false;
      notice = result.message;
    } else if (result.kind === 'cancelled') composerFeedback = result.message;
    else composerError = result.message;
  }
</script>

<svelte:window onkeydown={handleKey} />

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <StatusListPane
    {recent}
    {viewed}
    own={split.own}
    onstatuschange={() => void loadStatusList(true)}
    {newCount}
    selectedJid={selectedJid}
    {now}
    onselect={selectGroup}
    oncompose={() => {
      composerError = '';
      composerFeedback = '';
      composerOpen = true;
    }}
  />
  {#if loading}
    <main class="glass-main flex h-full flex-col items-center justify-center gap-gutter-md">
      <p class="text-body-sm text-on-surface-variant">Cargando estados…</p>
      {#if chatOrigin}<StatusBackButton onback={returnToChat} />{/if}
    </main>
  {:else if error}
    <main class="glass-main flex h-full flex-col items-center justify-center gap-gutter-md">
      <p role="alert" class="text-body-sm text-error">{error}</p>
      {#if chatOrigin}<StatusBackButton onback={returnToChat} />{/if}
    </main>
  {:else if selectedGroup && currentItem}
    <StatusViewer
      group={selectedGroup}
      item={currentItem}
      index={activeIndexSafe}
      total={items.length}
      paused={paused || !viewerActive}
      phase={contentPhase}
      {progress}
      mediaUrl={media.url}
      mediaThumb={media.thumb}
      bind:replyText
      {replyStatus}
      sending={sending}
      {now}
      onback={chatOrigin ? returnToChat : undefined}
      enterFrom={chatOrigin?.origin ?? null}
      enterKey={chatOrigin?.token ?? 0}
      onready={() => media.markReady(currentSlideKey)}
      onerror={() => media.markError(currentSlideKey)}
      onretry={media.retry}
      onduration={(ms) => media.markVideoDuration(currentSlideKey, ms)}
      ontime={(ms) => media.markVideoTime(currentSlideKey, ms)}
      onended={() => markVideoEnded(currentSlideKey)}
      onpause={() => {
        if (viewerActive) paused = !paused;
      }}
      onreact={() => sendReply('❤️')}
      onreply={() => sendReply(replyText)}
    />
  {:else if chatOrigin}
    <main class="glass-main flex h-full flex-col items-center justify-center gap-gutter-md">
      <p class="text-body-sm text-on-surface-variant">Este estado ya no está disponible</p>
      <StatusBackButton onback={returnToChat} />
    </main>
  {:else if order.length > 0}
    <main class="glass-main flex h-full items-center justify-center">
      <p class="text-body-sm text-on-surface-variant">Elige un estado para ver</p>
    </main>
  {:else}
    <main class="glass-main flex h-full items-center justify-center">
      <p class="text-body-sm text-on-surface-variant">No hay estados para mostrar</p>
    </main>
  {/if}
</div>

<StatusComposer
  open={composerOpen}
  busy={composerBusy}
  error={composerError}
  feedback={composerFeedback}
  onpost={publish}
  onclose={() => {
    composerOpen = false;
  }}
/>

{#if notice}
  <p
    role="status"
    aria-live="polite"
    data-private
    class="glass-float fixed bottom-gutter-lg right-gutter-lg z-40 rounded-full px-gutter-lg
      py-gutter-sm text-body-sm text-primary"
  >
    {notice}
  </p>
{/if}
