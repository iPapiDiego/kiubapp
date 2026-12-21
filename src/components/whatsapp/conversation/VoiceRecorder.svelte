<script lang="ts">
  import type { VoiceRecorderController } from '../../../scripts/voice-recorder.svelte';
  import { formatVoiceTime, waveHeights } from '../../../scripts/voice-logic';

  interface Props {
    voice: VoiceRecorderController;
  }
  let { voice }: Props = $props();

  const ICON = {
    trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    play: 'M8 5v14l11-7z',
    send: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
  };
  const BAR_BUTTON = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/80 bg-surface-container-lowest/75 text-on-surface shadow-sm '
    + 'transition-colors duration-state-change hover:bg-surface-container-lowest '
    + 'disabled:cursor-default disabled:opacity-40';
  const PRIMARY_BUTTON = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full '
    + 'bg-primary text-on-primary shadow-md ring-1 ring-glass-specular/60 '
    + 'transition-transform duration-state-change active:scale-95 '
    + 'disabled:cursor-default disabled:opacity-60 disabled:active:scale-100';

  let bar = $state<HTMLDivElement | null>(null);
  const view = $derived(voice.view);
  const active = $derived(voice.active);
  const busy = $derived(voice.busy);
  const sending = $derived(view.phase === 'sending');
  const paused = $derived(view.phase === 'paused');
  const heights = $derived(waveHeights(view.levels));

  $effect(() => {
    if (active && bar) bar.focus({ preventScroll: true });
  });

  function handleKey(event: KeyboardEvent): void {
    if (!active) return;
    if (event.key === 'Escape') {
      if (sending) return;
      event.preventDefault();
      event.stopPropagation();
      voice.cancel();
      return;
    }
    if (event.repeat || document.activeElement !== bar) return;
    if (event.key === 'Enter') {
      if (!voice.canSend) return;
      event.preventDefault();
      void voice.send();
      return;
    }
    if (event.key === ' ' || event.code === 'Space') {
      if (view.phase !== 'recording' && view.phase !== 'paused') return;
      event.preventDefault();
      voice.togglePause();
    }
  }
</script>

<svelte:window onkeydown={handleKey} />

<div
  bind:this={bar}
  role="group"
  aria-label="Grabación de nota de voz"
  tabindex="-1"
  class="flex min-h-[52px] items-center gap-gutter-sm rounded-full border border-glass-specular
    bg-surface-container-lowest/65 px-gutter-md py-gutter-sm shadow-lg ring-1 ring-glass-specular/60
    backdrop-blur-2xl"
>
  <button
    type="button"
    aria-label="Descartar nota de voz"
    title="Descartar (Esc)"
    disabled={sending}
    onclick={() => voice.cancel()}
    class="{BAR_BUTTON} hover:text-error disabled:hover:text-on-surface"
  >
    <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={ICON.trash} /></svg>
  </button>

  <div class="flex min-w-0 flex-1 items-center gap-gutter-sm">
    {#if sending}
      <span
        class="inline-flex min-w-0 items-center gap-gutter-xs font-body text-body-sm
          text-on-surface"
      >
        <span
          class="h-4 w-4 shrink-0 rounded-full border-2 border-current border-t-transparent
            motion-safe:animate-spin"
          aria-hidden="true"
        ></span>
        <span class="truncate">Enviando…</span>
      </span>
    {:else}
      <span
        class="h-2.5 w-2.5 shrink-0 rounded-full
          {view.phase === 'recording'
            ? 'bg-tertiary motion-safe:animate-pulse'
            : 'bg-outline'}"
        aria-hidden="true"
      ></span>
      <span class="shrink-0 font-mono text-mono-sm text-on-surface tabular-nums">
        {formatVoiceTime(view.elapsedMs)}
      </span>
      <span
        class="flex h-6 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden"
        aria-hidden="true"
      >
        {#each heights as height, index (index)}
          <span
            class="w-1 shrink-0 rounded-full {paused ? 'bg-outline' : 'bg-primary'}"
            style={`height: ${height}px`}
          ></span>
        {/each}
      </span>
    {/if}
  </div>

  <button
    type="button"
    aria-label={paused ? 'Reanudar grabación' : 'Pausar grabación'}
    title={paused ? (view.limited ? 'Límite alcanzado' : 'Reanudar (Espacio)') : 'Pausar (Espacio)'}
    disabled={busy || (!paused && view.phase !== 'recording') || (paused && !voice.canResume)}
    onclick={() => voice.togglePause()}
    class={BAR_BUTTON}
  >
    <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={paused ? ICON.play : ICON.pause} /></svg>
  </button>

  <button
    type="button"
    aria-label="Enviar nota de voz"
    title="Enviar (Enter)"
    disabled={busy || !voice.canSend}
    onclick={() => void voice.send()}
    class={PRIMARY_BUTTON}
  >
    {#if sending}
      <span
        class="h-4 w-4 rounded-full border-2 border-current border-t-transparent
          motion-safe:animate-spin"
        aria-hidden="true"
      ></span>
    {:else}
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.send} /></svg>
    {/if}
  </button>

  <span class="sr-only" role="status" aria-live="polite">{voice.announcement}</span>
</div>
