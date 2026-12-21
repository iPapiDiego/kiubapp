<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatClock, formatDuration } from '../../../scripts/conversation-logic';
  import {
    audioCoordinator, nextSpeed, openMediaSource, speedLabel,
  } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import {
    readReadReceipts,
    subscribeReadReceipts,
    visibleReceiptStatus,
  } from '../../../scripts/receipts-preference';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const STATUS_LABEL: Record<string, string> = {
    pending: 'Pendiente de envío',
    sent: 'Enviado',
    delivered: 'Entregado',
    read: 'Leído',
    failed: 'Error al enviar',
  };
  const WAVE = [0.45, 0.72, 0.95, 0.55, 0.85, 0.42, 0.7, 0.5, 0.88, 0.6, 0.36, 0.8];
  const native = isTauriRuntime();
  const key = `audio:${message.id}`;
  const duration = $derived(Math.max(1, message.media?.duration_s ?? 0));
  const progress = $derived(mediaUi.progress[message.id] ?? null);
  let readReceipts = $state(readReadReceipts());
  onMount(() => subscribeReadReceipts((enabled) => {
    readReceipts = enabled;
  }));
  const visibleStatus = $derived(visibleReceiptStatus(message.status, readReceipts));
  const statusKind = $derived.by(() => {
    if (!message.from_me) return '';
    if (visibleStatus === 'pending') return 'schedule';
    if (visibleStatus === 'sent') return 'done';
    if (visibleStatus === 'delivered' || visibleStatus === 'read') return 'done_all';
    if (visibleStatus === 'failed') return 'error';
    return '';
  });
  const statusClass = $derived(
    visibleStatus === 'failed'
      ? 'text-error'
      : visibleStatus === 'read'
        ? 'text-read'
        : 'text-tick',
  );

  let playing = $state(false);
  let loading = $state(false);
  let error = $state(false);
  let currentTime = $state(0);
  let speed = $state(1);
  let audio: HTMLAudioElement | null = null;
  let demoTimer: ReturnType<typeof setInterval> | undefined;

  function stop(): void {
    playing = false;
    if (audio) audio.pause();
    if (demoTimer) clearInterval(demoTimer);
    demoTimer = undefined;
  }

  function startDemo(): void {
    playing = true;
    if (demoTimer) clearInterval(demoTimer);
    demoTimer = setInterval(() => {
      currentTime += 0.25 * speed;
      if (currentTime >= duration) {
        currentTime = 0;
        stop();
      }
    }, 250);
  }

  async function toggle(): Promise<void> {
    if (playing) {
      stop();
      return;
    }
    if (loading) return;
    error = false;
    if (!native) {
      if (currentTime >= duration) currentTime = 0;
      audioCoordinator.register(key, stop);
      audioCoordinator.activate(key);
      startDemo();
      return;
    }
    if (!audio) {
      loading = true;
      try {
        const source = await openMediaSource(true, message);
        const element = new Audio(source.url);
        element.playbackRate = speed;
        element.ontimeupdate = () => { currentTime = element.currentTime; };
        element.onended = () => { stop(); currentTime = 0; };
        element.onerror = () => { error = true; playing = false; };
        audio = element;
      } catch {
        error = true;
        return;
      } finally {
        loading = false;
      }
    }
    try {
      audioCoordinator.register(key, stop);
      audioCoordinator.activate(key);
      audio.playbackRate = speed;
      await audio.play();
      playing = true;
    } catch {
      error = true;
      playing = false;
    }
  }

  function cycleSpeed(): void {
    speed = nextSpeed(speed);
    if (audio) audio.playbackRate = speed;
  }

  onDestroy(() => {
    stop();
    audioCoordinator.release(key);
    if (audio) {
      audio.src = '';
      audio = null;
    }
  });
</script>

<div class="flex flex-col gap-gutter-xs">
  <div class="flex items-center gap-gutter-md">
    <button
      type="button"
      aria-label={playing ? 'Pausar audio' : 'Reproducir audio'}
      title={playing ? 'Pausar audio' : 'Reproducir audio'}
      onclick={toggle}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary
        text-on-primary shadow-sm transition-transform duration-state-change active:scale-95"
    >
      <Icon name={playing ? 'pause' : 'play_arrow_fill'} class="h-5 w-5" />
    </button>
    <span class="flex h-6 items-center gap-1" aria-hidden="true">
      {#each WAVE as level, index (index)}
        <span
          class="w-1 rounded-full {currentTime > 0 && index / WAVE.length <= currentTime / duration
            ? 'bg-primary'
            : 'bg-outline-variant'}"
          style={`height: ${Math.round(level * 22)}px`}
        ></span>
      {/each}
    </span>
    <button
      type="button"
      aria-label={`Velocidad ${speedLabel(speed)}`}
      title="Cambiar velocidad"
      onclick={cycleSpeed}
      class="mx-gutter-sm shrink-0 rounded-full border border-white/90 bg-white/90
        px-gutter-md py-0.5 font-mono text-mono-sm text-on-surface tabular-nums shadow-sm
        hover:bg-white dark:border-glass-specular/80 dark:bg-surface-container-lowest/80
        dark:hover:bg-surface-container-high"
    >{speedLabel(speed)}</button>
    <div class="flex shrink-0 flex-col items-end">
      <span class="font-mono text-mono-sm text-on-surface tabular-nums">
        {loading ? `${progress?.percent ?? 0}%` : formatDuration(playing ? currentTime : duration)}
      </span>
      <span class="inline-flex items-center gap-1 font-body text-body-sm tabular-nums
        {message.from_me ? 'text-on-secondary-container' : 'text-on-surface-variant'}">
        {formatClock(message.timestamp)}
        {#if statusKind}
          <Icon
            name={statusKind}
            class="h-[15px] w-[15px] {statusClass}"
            label={STATUS_LABEL[visibleStatus ?? ''] ?? ''}
          />
        {/if}
      </span>
    </div>
  </div>
  {#if error}
    <div class="flex items-center gap-gutter-sm">
      <span class="font-body text-body-sm text-error">No se pudo reproducir</span>
      <button
        type="button"
        onclick={toggle}
        class="rounded-full border border-glass-specular/80 bg-surface-container-lowest
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {/if}
</div>
