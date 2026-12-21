<script lang="ts">
  import { onMount } from 'svelte';
  import type { WaStatusGroup } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    STATUS_ITEM_MS, advanceStatusPosition, clampStatusIndex, countNewStatuses,
    resolveStatusSelection, splitStatusGroups, statusPostError, statusProgress,
    statusReplyError,
  } from '../../../scripts/status-logic';
  import {
    loadStatusMedia, loadStatuses, markStatusSeen, onStatusUpdate, postTextStatus,
    replyStatus as sendStatusReply, whenShellReady,
  } from '../../../scripts/f5-data';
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
  let media = $state<{ url: string | null; thumb: string | null }>({ url: null, thumb: null });
  let composerOpen = $state(false), composerBusy = $state(false);
  let composerError = $state(''), composerFeedback = $state(''), notice = $state('');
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
  const progress = $derived(statusProgress(elapsed));
  let lastKey = '';
  const seen = new Set<string>();
  $effect(() => {
    const next = resolveStatusSelection(
      selectedJid,
      order.map((group) => group.jid),
      !native,
    );
    if (next === selectedJid) return;
    selectedJid = next;
    activeIndex = 0;
    paused = false;
  });
  $effect(() => {
    const key = `${selectedJid}:${activeIndexSafe}`;
    if (key === lastKey) return;
    lastKey = key;
    elapsed = 0;
    replyText = '';
    replyStatus = '';
  });
  $effect(() => {
    const group = selectedGroup;
    const item = currentItem;
    if (!group || !item || item.viewed) return;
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
    if (!currentItem || paused || composerOpen || loading) return;
    const timer = setInterval(() => {
      elapsed += 100;
      if (elapsed >= STATUS_ITEM_MS) {
        elapsed = 0;
        advance(1);
      }
    }, 100);
    return () => clearInterval(timer);
  });
  $effect(() => {
    const group = selectedGroup;
    const item = currentItem;
    media = { url: null, thumb: null };
    if (!group || !item || (item.kind !== 'image' && item.kind !== 'video')) return;
    let active = true;
    void loadStatusMedia(group.jid, item.id)
      .then((next) => {
        if (active) media = next;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  });
  onMount(() => {
    let active = true;
    const stopReady = whenShellReady(() => {
      void loadStatuses(true)
        .then((list) => {
          if (active) groups = list;
        })
        .catch(() => {
          if (active) error = 'No se pudieron cargar los estados.';
        })
        .finally(() => {
          if (active) loading = false;
        });
    });
    const stopUpdates = onStatusUpdate(() => {
      void loadStatuses(true)
        .then((list) => {
          if (active) groups = list;
        })
        .catch(() => {});
    });
    const clock = setInterval(() => {
      now = Math.floor(Date.now() / 1000);
    }, 60_000);
    return () => {
      active = false;
      stopReady();
      stopUpdates();
      clearInterval(clock);
    };
  });
  function selectGroup(jid: string): void {
    selectedJid = jid;
    activeIndex = 0;
    paused = false;
    elapsed = 0;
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
    elapsed = 0;
  }
  function handleKey(event: KeyboardEvent): void {
    if (composerOpen) return;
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
    sending = true;
    replyStatus = '';
    try {
      await sendStatusReply({
        jid: group.jid,
        id: item.id,
        text: text.trim(),
        client_id: crypto.randomUUID(),
      });
      replyStatus = 'Respuesta enviada.';
      replyText = '';
    } catch {
      replyStatus = 'No se pudo enviar la respuesta.';
    } finally {
      sending = false;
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
    try {
      const ok = await postTextStatus({
        text: text.trim(),
        background,
        client_id: crypto.randomUUID(),
      });
      if (!ok) {
        composerFeedback = 'Publicación cancelada.';
        return;
      }
      composerOpen = false;
      notice = 'Estado publicado.';
    } catch {
      composerError = 'No se pudo publicar el estado.';
    } finally {
      composerBusy = false;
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
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
      <p class="text-body-sm text-on-surface-variant">Cargando estados…</p>
    </main>
  {:else if error}
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
      <p role="alert" class="text-body-sm text-error">{error}</p>
    </main>
  {:else if selectedGroup && currentItem}
    <StatusViewer
      group={selectedGroup}
      item={currentItem}
      index={activeIndexSafe}
      total={items.length}
      {paused}
      {progress}
      mediaUrl={media.url}
      mediaThumb={media.thumb}
      bind:replyText
      {replyStatus}
      sending={sending}
      {now}
      onpause={() => {
        paused = !paused;
      }}
      onreact={() => sendReply('❤️')}
      onreply={() => sendReply(replyText)}
    />
  {:else if order.length > 0}
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
      <p class="text-body-sm text-on-surface-variant">Elige un estado para ver</p>
    </main>
  {:else}
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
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
    class="fixed bottom-gutter-lg right-gutter-lg z-40 rounded-full border border-glass-specular/90
      bg-surface-container-lowest/90 px-gutter-lg py-gutter-sm text-body-sm text-primary shadow-lg
      backdrop-blur-xl"
  >
    {notice}
  </p>
{/if}
