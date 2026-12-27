<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { formatClock, formatDuration } from '../../../scripts/conversation-logic';
  import { audioPlayer } from '../../../scripts/audio-player';
  import { speedLabel } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import {
    readReadReceipts,
    subscribeReadReceipts,
    visibleReceiptStatus,
  } from '../../../scripts/receipts-preference';
  import Icon from '../../ui/Icon.svelte';
  import AudioWave from './AudioWave.svelte';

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

  /** El reproductor avisa con cada cambio de este audio. */
  let revision = $state(0);
  const view = $derived.by(() => {
    void revision;
    return audioPlayer.snapshot(message);
  });
  const playing = $derived(view.playing);
  const loading = $derived(view.loading);
  /** Sin empezar o al terminar, la duración total; a medias, por dónde va. */
  const clock = $derived(formatDuration(view.position > 0 ? view.position : view.duration));
  $effect(() => audioPlayer.subscribe(message.id, () => { revision += 1; }));
  /** Los efectos de reproducir solo siguen a una pulsación: una fila reciclada no anima. */
  let touched = $state(false);

  function toggle(): void {
    touched = true;
    audioPlayer.toggle(message);
  }
</script>

<div data-private class="audio-card flex min-w-0 max-w-full flex-col gap-gutter-xs">
  <div class="flex min-w-0 max-w-full items-center gap-gutter-sm">
    <button
      type="button"
      aria-label={playing ? 'Pausar audio' : 'Reproducir audio'}
      title={playing ? 'Pausar audio' : 'Reproducir audio'}
      onclick={toggle}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary
        text-on-primary shadow-sm transition-transform duration-state-change active:scale-95"
    >
      {#key playing}
        <span class="inline-flex {touched ? 'icon-swap' : ''}">
          <Icon name={playing ? 'pause' : 'play_arrow_fill'} class="h-5 w-5" />
        </span>
      {/key}
    </button>
    <AudioWave
      levels={view.levels}
      position={view.position}
      duration={view.duration}
      {playing}
      onseek={(seconds) => audioPlayer.seek(message, seconds)}
      onvisible={() => audioPlayer.watch(message.id)}
    />
    <button
      type="button"
      aria-label={`Velocidad ${speedLabel(view.speed)}`}
      title="Cambiar velocidad"
      onclick={() => audioPlayer.cycleSpeed()}
      class="audio-speed inline-flex min-h-9 shrink-0 items-center rounded-full border border-white/90 glass-tint [--glass-tint-o:90%] dark:[--glass-tint-o:80%]
        px-gutter-sm text-mono-sm text-on-surface tabular-nums shadow-sm
        hover:bg-white dark:border-glass-specular/80
        dark:hover:bg-surface-container-high"
    >{speedLabel(view.speed)}</button>
    <div class="audio-meta flex min-w-0 shrink-0 flex-col items-end">
      <span class="audio-time text-mono-sm text-on-surface tabular-nums">
        {loading ? `${progress?.percent ?? 0}%` : clock}
      </span>
      <span class="inline-flex items-center gap-1 font-body text-body-sm tabular-nums
        {message.from_me ? 'text-on-secondary-container' : 'text-on-surface-variant'}">
        {formatClock(message.timestamp)}
        {#if statusKind}
          <Icon
            name={statusKind}
            class="h-[15px] w-[15px] shrink-0 {statusClass}"
            label={STATUS_LABEL[visibleStatus ?? ''] ?? ''}
          />
        {/if}
      </span>
    </div>
  </div>
  {#if view.error}
    <div class="flex items-center gap-gutter-sm">
      <span class="font-body text-body-sm text-error">No se pudo reproducir</span>
      <button
        type="button"
        onclick={toggle}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {/if}
</div>

<style>
  .audio-time,
  .audio-meta {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
  }
</style>
