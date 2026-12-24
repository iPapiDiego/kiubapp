<script lang="ts">
  import { onMount } from 'svelte';
  import { formatDuration } from '../../../scripts/conversation-logic';
  import {
    BAR_STEP, BAR_WIDTH, WAVE_HEIGHT, MAX_BARS, barCount, playedFraction, resampleLevels, seekKey, wavePath,
  } from '../../../scripts/audio-wave';

  interface Props {
    levels: number[] | undefined;
    position: number;
    duration: number;
    playing: boolean;
    onseek: (seconds: number) => void;
    onvisible: () => () => void;
  }
  let { levels, position, duration, playing, onseek, onvisible }: Props = $props();

  let host: HTMLDivElement;
  let width = $state((MAX_BARS - 1) * BAR_STEP + BAR_WIDTH);
  let calm = $state(false);
  let dragging = false;
  const count = $derived(barCount(width));
  const drawn = $derived((count - 1) * BAR_STEP + BAR_WIDTH);
  const path = $derived(wavePath(resampleLevels(levels, count)));
  const fraction = $derived(playedFraction(position, duration));
  /** A píxel entero (de barra en barra con movimiento reducido): no repinta si no cambia a la vista. */
  const steps = $derived(calm ? count : drawn);
  const shown = $derived(Math.ceil(fraction * steps) / steps);

  onMount(() => {
    calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const resize = new ResizeObserver(([entry]) => { if (entry) width = entry.contentRect.width; });
    resize.observe(host);
    let unwatch: (() => void) | null = null;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) unwatch ??= onvisible();
      else { unwatch?.(); unwatch = null; }
    });
    seen.observe(host);
    return () => { resize.disconnect(); seen.disconnect(); unwatch?.(); };
  });

  function seekTo(event: PointerEvent): void {
    const box = host.getBoundingClientRect();
    onseek(playedFraction(event.clientX - box.left, Math.min(box.width, drawn)) * duration);
  }

  function down(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    host.setPointerCapture(event.pointerId);
    host.focus({ preventScroll: true });
    seekTo(event);
  }

  function key(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = seekKey(event.key, position, duration);
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    onseek(target);
  }
</script>

<div
  bind:this={host}
  role="slider"
  tabindex="0"
  aria-label="Posición del audio"
  aria-valuemin={0}
  aria-valuemax={Math.round(duration)}
  aria-valuenow={Math.round(position)}
  aria-valuetext={`${formatDuration(position)} de ${formatDuration(duration)}`}
  class="audio-wave relative h-6 w-[158px] min-w-12 shrink grow cursor-pointer touch-none rounded
    focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
    {playing ? 'audio-playing' : ''}"
  onpointerdown={down}
  onpointermove={(event) => { if (dragging) seekTo(event); }}
  onpointerup={() => { dragging = false; }}
  onpointercancel={() => { dragging = false; }}
  onkeydown={key}
  ondblclick={(event) => event.stopPropagation()}
>
  <svg class="audio-bars absolute left-0 top-0 fill-outline-variant" width={drawn} height={WAVE_HEIGHT} aria-hidden="true">
    <path d={path} />
  </svg>
  <svg
    class="audio-bars absolute left-0 top-0 fill-primary"
    width={drawn}
    height={WAVE_HEIGHT}
    style={`clip-path: inset(0 ${(1 - shown) * 100}% 0 0)`}
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
</div>
