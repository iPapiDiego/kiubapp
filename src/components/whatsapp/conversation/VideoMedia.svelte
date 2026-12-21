<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatDuration } from '../../../scripts/conversation-logic';
  import { loadThumbnail, openMediaSource } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const ICON = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    video:
      'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 '
      + '1-.45 1-1v-3.5l4 4v-11l-4 4z',
  };
  const native = isTauriRuntime();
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
  class="relative w-72 max-w-full overflow-hidden rounded-lg border border-glass-specular/80
    bg-surface-container-lowest/55"
>
  {#if url && native}
    <video
      controls
      autoplay
      playsinline
      poster={thumb ?? undefined}
      src={url}
      aria-label={message.caption?.trim() || 'Vídeo'}
      class="h-48 w-full bg-scrim object-contain"
    ></video>
  {:else}
    <button
      type="button"
      aria-label={demoPlaying ? 'Pausar vídeo' : 'Reproducir vídeo'}
      title={demoPlaying ? 'Pausar vídeo' : 'Reproducir vídeo'}
      onclick={play}
      class="relative block h-48 w-full"
    >
      {#if thumb}
        <img src={thumb} alt="Vídeo" draggable="false" class="h-full w-full object-cover" />
      {:else}
        <span
          class="flex h-full w-full items-center justify-center bg-surface-container-low
            text-on-surface-variant"
          aria-hidden="true"
        >
          <svg class="h-10 w-10" viewBox="0 0 24 24" fill="currentColor">
            <path d={ICON.video} />
          </svg>
        </span>
      {/if}
      <span
        class="absolute left-1/2 top-1/2 inline-flex h-12 w-12 -translate-x-1/2 -translate-y-1/2
          items-center justify-center rounded-full bg-surface-container-lowest/90 text-primary
          shadow-md backdrop-blur-xl"
        aria-hidden="true"
      >
        <svg class="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
          <path d={demoPlaying ? ICON.pause : ICON.play} />
        </svg>
      </span>
      <span
        class="absolute bottom-gutter-xs right-gutter-xs rounded-full border border-glass-specular
          bg-surface-container-lowest/85 px-gutter-sm py-0.5 font-mono text-mono-sm text-on-surface
          tabular-nums backdrop-blur-md"
      >{formatDuration(duration)}</span>
      {#if demoPlaying}
        <span
          class="absolute inset-x-0 bottom-0 flex items-center gap-gutter-sm bg-surface-container-lowest/85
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
        bg-surface-container-lowest/90 p-gutter-sm text-center backdrop-blur-sm"
    >
      <span class="font-body text-body-sm text-error">No se pudo descargar el vídeo</span>
      <button
        type="button"
        onclick={play}
        class="rounded-full border border-glass-specular/80 bg-surface-container-lowest
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {:else if opening}
    <div
      class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center
        gap-gutter-xs bg-surface-container-lowest/70 backdrop-blur-sm"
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
