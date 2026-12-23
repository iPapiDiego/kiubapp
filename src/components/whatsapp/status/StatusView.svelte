<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { WaStatusGroup } from '../../../types/wa';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    STATUS_ITEM_MS, advanceStatusPosition, clampStatusIndex, countNewStatuses,
    resolveStatusSelection, splitStatusGroups, statusPostError, statusProgress,
    statusReplyError, statusShouldAdvance, statusShouldMarkSeen, statusSlideDurationMs,
    statusTimerActive, statusViewerCanRun, statusViewerPaused, keepViewed, type StatusContentPhase,
    type StatusViewerGate,
  } from '../../../scripts/status-logic';
  import {
    markStatusSeen, onStatusUpdate, postTextStatus, replyStatus as sendStatusReply,
    requestStatusMedia, loadStatuses, type StatusMediaRequest,
  } from '../../../scripts/f5-data';
  import {
    accountGeneration, onAccountChange, revokeObjectUrl,
  } from '../../../scripts/account-reset';
  import { observeStatusViewerGate } from '../../../scripts/status-viewer-gate';
  import { clearMediaCaches, isShellReady } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import StatusListPane from './StatusListPane.svelte';
  import StatusViewer from './StatusViewer.svelte';
  import StatusComposer from './StatusComposer.svelte';
  const native = isTauriRuntime();
  let groups = $state<WaStatusGroup[]>([]);
  let loading = $state(true), error = $state('');
  let selectedJid = $state<string | null>(null), activeIndex = $state(0);
  let paused = $state(false), elapsed = $state(0);
  let now = $state(Math.floor(Date.now() / 1000));
  let replyText = $state(''), replyStatus = $state(''), sending = $state(false);
  let mediaUrl = $state<string | null>(null);
  let mediaThumb = $state<string | null>(null);
  let mediaPhase = $state<StatusContentPhase>('loading');
  let mediaKey = $state('');
  let mediaRetry = $state(0);
  let videoDuration = $state(0);
  let videoTime = $state(0);
  let composerOpen = $state(false), composerBusy = $state(false);
  let composerError = $state(''), composerFeedback = $state(''), notice = $state('');
  let gate = $state<StatusViewerGate>({
    sectionVisible: false,
    windowVisible: false,
    windowFocused: false,
    appLocked: true,
  });
  const viewerActive = $derived(statusViewerCanRun(gate));
  let alive = false;
  let loadSeq = 0;
  let mediaRequestKey = '';
  let lastMediaUrl: string | null = null;
  let preloadKey = '';
  const mediaRequests = new Map<string, StatusMediaRequest>();
  const split = $derived(splitStatusGroups(groups));
  const recent = $derived(split.recent);
  const viewed = $derived(split.viewed);
  const order = $derived([...recent, ...viewed]);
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
  const contentPhase = $derived<StatusContentPhase>(
    !currentItem
      ? 'loading'
      : currentItem.kind === 'text'
        ? 'ready'
        : mediaKey === currentSlideKey
          ? mediaPhase
          : 'loading',
  );
  const videoDriven = $derived(native && currentItem?.kind === 'video');
  const slideDurationMs = $derived(
    currentItem
      ? statusSlideDurationMs({
          item: currentItem,
          videoDriven,
          videoDurationMs: videoDuration,
        })
      : 0,
  );
  const progress = $derived(statusProgress(videoDriven ? videoTime : elapsed, slideDurationMs));
  let lastKey = '';
  const seen = new Set<string>();

  function resetSlideClock(): void {
    elapsed = 0;
    videoTime = 0;
    videoDuration = 0;
  }

  function statusMediaRequest(jid: string, id: string): StatusMediaRequest {
    const key = `${jid}:${id}`;
    const cached = mediaRequests.get(key);
    if (cached) return cached;
    const request = requestStatusMedia(jid, id);
    mediaRequests.set(key, request);
    return request;
  }

  function markMediaReady(key: string): void {
    if (!key || key !== currentSlideKey) return;
    mediaKey = key;
    mediaPhase = 'ready';
  }

  function markMediaError(key: string): void {
    if (!key || key !== currentSlideKey) return;
    mediaKey = key;
    mediaPhase = 'error';
  }

  function retryStatusMedia(): void {
    if (!selectedGroup || !currentItem) return;
    const key = `${selectedGroup.jid}:${currentItem.id}`;
    mediaRequests.delete(key);
    mediaRequestKey = '';
    mediaKey = key;
    mediaPhase = 'loading';
    mediaRetry += 1;
  }

  function markVideoDuration(key: string, ms: number): void {
    if (key !== currentSlideKey || !Number.isFinite(ms) || ms <= 0) return;
    videoDuration = ms;
  }

  function markVideoTime(key: string, ms: number): void {
    if (key !== currentSlideKey || !Number.isFinite(ms) || ms < 0) return;
    videoTime = ms;
  }

  function markVideoEnded(key: string): void {
    if (key !== currentSlideKey || !viewerActive || paused) return;
    advance(1);
  }

  $effect(() => {
    const next = resolveStatusSelection(
      selectedJid,
      order.map((group) => group.jid),
      !native,
    );
    if (next === selectedJid) return;
    selectedJid = next;
    activeIndex = 0;
    paused = true;
    resetSlideClock();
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
    lastKey = key;
    resetSlideClock();
    replyText = '';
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
    void markStatusSeen(group.jid, item.id).catch(() => {});
  });
  $effect(() => {
    const item = currentItem;
    if (!item) return;
    const driven = native && item.kind === 'video';
    if (!statusTimerActive({
      gate,
      paused,
      phase: contentPhase,
      composerOpen,
      item,
      videoDriven: driven,
      videoDurationMs: videoDuration,
    })) return;
    if (driven) return;
    const duration = statusSlideDurationMs({
      item,
      videoDriven: driven,
      videoDurationMs: videoDuration,
    });
    if (duration <= 0) return;
    const timer = setInterval(() => {
      elapsed += 100;
      if (statusShouldAdvance(elapsed, duration)) {
        elapsed = 0;
        advance(1);
      }
    }, 100);
    return () => clearInterval(timer);
  });
  $effect(() => {
    const group = selectedGroup;
    const item = currentItem;
    const allowed = viewerActive;
    const lockedApp = gate.appLocked;
    void mediaRetry;
    const hasMedia = Boolean(
      group && item && (item.kind === 'image' || item.kind === 'video'),
    );
    if (lockedApp) {
      mediaRequestKey = '';
      mediaKey = '';
      mediaPhase = 'loading';
      mediaUrl = null;
      mediaThumb = null;
      videoDuration = 0;
      videoTime = 0;
      revokeObjectUrl(lastMediaUrl);
      lastMediaUrl = null;
      return;
    }
    if (!hasMedia || !group || !item) {
      if (mediaRequestKey !== '') {
        mediaRequestKey = '';
        mediaKey = '';
        mediaPhase = 'loading';
        mediaUrl = null;
        mediaThumb = null;
        videoDuration = 0;
        videoTime = 0;
        revokeObjectUrl(lastMediaUrl);
        lastMediaUrl = null;
      }
      return;
    }
    const key = `${group.jid}:${item.id}`;
    if (key !== mediaRequestKey) {
      mediaRequestKey = key;
      mediaKey = key;
      mediaPhase = 'loading';
      mediaUrl = null;
      mediaThumb = null;
      videoDuration = 0;
      videoTime = 0;
      revokeObjectUrl(lastMediaUrl);
      lastMediaUrl = null;
    }
    if (!allowed) return;
    const phase = untrack(() => mediaPhase);
    if (phase === 'ready' || phase === 'error') return;
    if (!native) {
      mediaPhase = 'ready';
      return;
    }
    let active = true;
    const generation = accountGeneration();
    const request = statusMediaRequest(group.jid, item.id);
    void request.thumb.then((png) => {
      if (!active || generation !== accountGeneration() || mediaRequestKey !== key) return;
      if (png) mediaThumb = png;
    });
    void request.source.then((url) => {
      if (!active || generation !== accountGeneration() || mediaRequestKey !== key) return;
      if (!url) {
        mediaPhase = 'error';
        return;
      }
      lastMediaUrl = url;
      mediaUrl = url;
    });
    return () => {
      active = false;
    };
  });
  $effect(() => {
    const group = selectedGroup;
    const item = currentItem;
    if (!native || !viewerActive || !group || !item || contentPhase !== 'ready') return;
    const next = items[activeIndexSafe + 1];
    if (!next || (next.kind !== 'image' && next.kind !== 'video')) return;
    const key = `${group.jid}:${next.id}`;
    if (preloadKey === key) return;
    preloadKey = key;
    statusMediaRequest(group.jid, next.id);
  });

  function resetStatusView(): void {
    loadSeq += 1;
    groups = [];
    loading = true;
    error = '';
    selectedJid = null;
    activeIndex = 0;
    paused = true;
    elapsed = 0;
    replyText = '';
    replyStatus = '';
    sending = false;
    composerOpen = false;
    composerBusy = false;
    composerError = '';
    composerFeedback = '';
    notice = '';
    seen.clear();
    lastKey = '';
    mediaRequestKey = '';
    preloadKey = '';
    mediaKey = '';
    mediaPhase = 'loading';
    mediaUrl = null;
    mediaThumb = null;
    videoDuration = 0;
    videoTime = 0;
    mediaRequests.clear();
    revokeObjectUrl(lastMediaUrl);
    lastMediaUrl = null;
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
        mediaRequests.clear();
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
      stopGate();
      life.stop();
      stopAccount();
      stopUpdates();
      stopClock();
      mediaRequestKey = '';
      preloadKey = '';
      mediaRequests.clear();
      revokeObjectUrl(lastMediaUrl);
      lastMediaUrl = null;
    };
  });
  function selectGroup(jid: string): void {
    selectedJid = jid;
    activeIndex = 0;
    paused = !viewerActive;
    resetSlideClock();
  }
  function advance(delta: number): void {
    const group = selectedGroup;
    if (!group) return;
    const next = advanceStatusPosition(order, group.jid, activeIndexSafe, delta);
    if (!next) return;
    if (next.ended) {
      paused = true;
      elapsed = STATUS_ITEM_MS;
      return;
    }
    selectedJid = next.jid;
    activeIndex = next.index;
    resetSlideClock();
  }
  function handleKey(event: KeyboardEvent): void {
    if (composerOpen || !viewerActive) return;
    const view = document.getElementById('status-view');
    if (!view || view.hidden) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      advance(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      advance(-1);
    } else if (event.key === ' ') {
      event.preventDefault();
      paused = !paused;
    }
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
    try {
      await sendStatusReply({
        jid: group.jid,
        id: item.id,
        text: text.trim(),
        client_id: crypto.randomUUID(),
      });
      if (generation !== accountGeneration()) return;
      replyStatus = 'Respuesta enviada.';
      replyText = '';
    } catch {
      if (generation !== accountGeneration()) return;
      replyStatus = 'No se pudo enviar la respuesta.';
    } finally {
      if (generation === accountGeneration()) sending = false;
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
    try {
      const ok = await postTextStatus({
        text: text.trim(),
        background,
        client_id: crypto.randomUUID(),
      });
      if (generation !== accountGeneration()) return;
      if (!ok) {
        composerFeedback = 'Publicación cancelada.';
        return;
      }
      composerOpen = false;
      notice = 'Estado publicado.';
    } catch {
      if (generation !== accountGeneration()) return;
      composerError = 'No se pudo publicar el estado.';
    } finally {
      if (generation === accountGeneration()) composerBusy = false;
    }
  }
</script>

<svelte:window onkeydown={handleKey} />

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <StatusListPane
    {recent}
    {viewed}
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
    <main class="glass-main flex h-full items-center justify-center">
      <p class="text-body-sm text-on-surface-variant">Cargando estados…</p>
    </main>
  {:else if error}
    <main class="glass-main flex h-full items-center justify-center">
      <p role="alert" class="text-body-sm text-error">{error}</p>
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
      mediaUrl={mediaUrl}
      mediaThumb={mediaThumb}
      bind:replyText
      {replyStatus}
      sending={sending}
      {now}
      onready={() => markMediaReady(currentSlideKey)}
      onerror={() => markMediaError(currentSlideKey)}
      onretry={retryStatusMedia}
      onduration={(ms) => markVideoDuration(currentSlideKey, ms)}
      ontime={(ms) => markVideoTime(currentSlideKey, ms)}
      onended={() => markVideoEnded(currentSlideKey)}
      onpause={() => {
        if (viewerActive) paused = !paused;
      }}
      onreact={() => sendReply('❤️')}
      onreply={() => sendReply(replyText)}
    />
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
    class="glass-float fixed bottom-gutter-lg right-gutter-lg z-40 rounded-full px-gutter-lg
      py-gutter-sm text-body-sm text-primary"
  >
    {notice}
  </p>
{/if}
