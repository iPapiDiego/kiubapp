<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatDuration } from '../../../scripts/conversation-logic';
  import {
    audioCoordinator, nextSpeed, openMediaSource, speedLabel,
  } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const WAVE = [0.45, 0.65, 0.9, 0.55, 1, 0.72, 0.85, 0.5, 0.62, 0.8, 0.52, 0.78, 0.95, 0.45, 0.68, 0.55];
  const ICON = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  };
  const native = isTauriRuntime();
  const key = `audio:${message.id}`;
  const duration = $derived(Math.max(1, message.media?.duration_s ?? 0));
  const progress = $derived(mediaUi.progress[message.id] ?? null);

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

<div class="flex flex-col gap-gutter-xs px-gutter-xs py-gutter-xs">
  <div class="flex items-center gap-gutter-md">
    <button
      type="button"
      aria-label={playing ? 'Pausar audio' : 'Reproducir audio'}
      title={playing ? 'Pausar audio' : 'Reproducir audio'}
      onclick={toggle}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary
        text-on-primary shadow-sm transition-transform duration-state-change active:scale-95"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={playing ? ICON.pause : ICON.play} />
      </svg>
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
      class="shrink-0 rounded-full border border-glass-specular bg-surface-container-lowest/80
        px-gutter-sm py-0.5 font-mono text-mono-sm text-on-surface tabular-nums
        hover:bg-surface-container-high"
    >{speedLabel(speed)}</button>
    <span class="shrink-0 font-mono text-mono-sm text-on-surface tabular-nums">
      {loading ? `${progress?.percent ?? 0}%` : formatDuration(playing ? currentTime : duration)}
    </span>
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
