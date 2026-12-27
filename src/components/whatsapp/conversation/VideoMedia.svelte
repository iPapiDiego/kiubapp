<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatDuration } from '../../../scripts/conversation-logic';
  import { loadThumbnail, openMediaSource } from '../../../scripts/conversation-media';
  import { mediaBoxStyle } from '../../../scripts/conversation-media-box';
  import { mediaBoxForMessage, rememberMediaMeasure } from '../../../scripts/conversation-media-size';
  import { mediaMeasureVersion } from '../../../scripts/conversation-media-size.svelte';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { fadeInOnce } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const native = isTauriRuntime();
  const box = $derived.by(() => {
    mediaMeasureVersion();
    return mediaBoxForMessage(message, 'video');
  });
  function handleThumbLoad(event: Event): void {
    const img = event.currentTarget as HTMLImageElement | null;
    if (img) rememberMediaMeasure(message, img.naturalWidth, img.naturalHeight);
  }
  function handleVideoMetadata(event: Event): void {
    const video = event.currentTarget as HTMLVideoElement | null;
    if (video) rememberMediaMeasure(message, video.videoWidth, video.videoHeight);
  }
  const duration = $derived(Math.max(0, message.media?.duration_s ?? 0));
  const progress = $derived(mediaUi.progress[message.id] ?? null);
  const percent = $derived(progress?.percent ?? 0);

  let thumb = $state<string | null>(null);
  let url = $state<string | null>(null);
  let opening = $state(false);
  let error = $state(false);
  let demoPlaying = $state(false);
  let demoTime = $state(0);
  let demoTimer: ReturnType<typeof setInterval> | undefined;

  $effect(() => {
    const id = message.id;
    void id;
    let alive = true;
    void loadThumbnail(native, message).then((value) => {
      if (alive && value) thumb = value;
    });
    return () => { alive = false; };
  });

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onCleared = (): void => {
      url = null;
      error = false;
    };
    window.addEventListener('wa-media-cache-cleared', onCleared);
    return () => window.removeEventListener('wa-media-cache-cleared', onCleared);
  });

  function stopDemo(): void {
    if (demoTimer) clearInterval(demoTimer);
    demoTimer = undefined;
    demoPlaying = false;
    demoTime = 0;
  }

  async function play(): Promise<void> {
    if (opening) return;
    error = false;
    if (!native) {
      if (demoPlaying) {
        stopDemo();
        return;
      }
      demoPlaying = true;
      demoTime = 0;
      demoTimer = setInterval(() => {
        demoTime += 0.25;
        if (demoTime >= duration) stopDemo();
      }, 250);
      return;
    }
    if (url) return;
    opening = true;
    try {
      const source = await openMediaSource(true, message);
      url = source.url;
    } catch {
      error = true;
    } finally {
      opening = false;
    }
  }

  onDestroy(stopDemo);
</script>

<div
  class="relative max-w-full overflow-hidden rounded-lg border border-glass-specular/80
    glass-tint [--glass-tint-o:55%]"
  style={mediaBoxStyle(box)}
>
  {#if url && native}
    <video
      data-private
      controls
      autoplay
      playsinline
      poster={thumb ?? undefined}
      src={url}
      aria-label={message.caption?.trim() || 'Vídeo'}
      onloadedmetadata={handleVideoMetadata}
      class="h-full w-full bg-scrim object-contain"
    ></video>
  {:else}
    <button
      type="button"
      aria-label={demoPlaying ? 'Pausar vídeo' : 'Reproducir vídeo'}
      title={demoPlaying ? 'Pausar vídeo' : 'Reproducir vídeo'}
      onclick={play}
      class="relative block h-full w-full"
    >
      {#if thumb}
        <img
          src={thumb}
          data-private
          alt="Vídeo"
          draggable="false"
          use:fadeInOnce={message.id}
          onload={handleThumbLoad}
          class="h-full w-full {box.crop ? 'object-cover' : 'object-contain'}"
        />
      {:else}
        <span
          class="flex h-full w-full items-center justify-center glass-tint [--glass-tint-color:var(--color-surface-container-low)]
            text-on-surface-variant"
          aria-hidden="true"
        >
          <Icon name="videocam" class="h-10 w-10" />
        </span>
      {/if}
      <span
        class="absolute left-1/2 top-1/2 inline-flex h-12 w-12 -translate-x-1/2 -translate-y-1/2
          items-center justify-center rounded-full glass-tint [--glass-tint-o:90%] text-primary
          shadow-md"
        aria-hidden="true"
      >
        <Icon name={demoPlaying ? 'pause' : 'play_arrow_fill'} class="h-6 w-6" />
      </span>
      <span
        class="absolute bottom-gutter-xs right-gutter-xs rounded-full border border-glass-specular
          glass-tint [--glass-tint-o:85%] px-gutter-sm py-0.5 font-body text-body-sm text-on-surface
          tabular-nums"
      >{formatDuration(duration)}</span>
      {#if demoPlaying}
        <span
          class="absolute inset-x-0 bottom-0 flex items-center gap-gutter-sm glass-tint [--glass-tint-o:85%]
            px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface"
        >
          <span class="h-1 flex-1 overflow-hidden rounded-full bg-surface-container-high">
            <span
              class="block h-full bg-primary"
              style={`width: ${duration > 0 ? Math.min(100, (demoTime / duration) * 100) : 0}%`}
            ></span>
          </span>
          <span class="tabular-nums">{formatDuration(demoTime)}</span>
        </span>
      {/if}
    </button>
  {/if}
  {#if error}
    <div
      class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-gutter-xs
        glass-tint [--glass-tint-o:90%] p-gutter-sm text-center"
    >
      <span class="font-body text-body-sm text-error">No se pudo descargar el vídeo</span>
      <button
        type="button"
        onclick={play}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {:else if opening}
    <div
      class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center
        gap-gutter-xs glass-tint [--glass-tint-o:70%]"
      role="status"
    >
      <span class="font-body text-body-sm text-on-surface tabular-nums">
        Descargando… {percent}%
      </span>
      <span class="block h-1 w-24 overflow-hidden rounded-full bg-surface-container-high">
        <span class="block h-full bg-primary" style={`width: ${percent}%`}></span>
      </span>
    </div>
  {/if}
</div>
