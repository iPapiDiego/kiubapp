<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { audioPlayer } from '../../../scripts/audio-player';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  let revision = $state(0);
  const view = $derived.by(() => {
    void revision;
    return audioPlayer.snapshot(message);
  });
  const active = $derived(view.playing || view.loading);
  const label = $derived(active ? 'Detener sonido' : 'Reproducir sonido del sticker');
  $effect(() => audioPlayer.subscribe(message.id, () => { revision += 1; }));

  function toggle(): void {
    if (active) {
      // Detener, no pausar: la siguiente pulsación empieza desde el principio.
      audioPlayer.pause();
      audioPlayer.seek(message, 0);
      return;
    }
    audioPlayer.toggle(message);
  }
</script>

{#if view.error}
  <div
    role="alert"
    class="glass-float absolute inset-x-0 bottom-0 flex items-center justify-between gap-1
      rounded-full py-0.5 pl-gutter-sm pr-0.5"
  >
    <span class="min-w-0 truncate font-body text-body-sm text-error">Sin sonido</span>
    <button
      type="button"
      onclick={toggle}
      class="inline-flex min-h-9 shrink-0 items-center rounded-full px-gutter-sm font-label
        text-label-sm text-primary hover:bg-surface-container-high focus-visible:outline-2
        focus-visible:outline-primary"
    >Reintentar</button>
  </div>
{:else}
  <button
    type="button"
    aria-label={label}
    title={label}
    aria-busy={view.loading}
    onclick={toggle}
    class="group absolute bottom-0 right-0 inline-flex h-11 w-11 items-center justify-center
      rounded-full focus-visible:outline-2 focus-visible:outline-primary"
  >
    <span
      class="glass-float inline-flex h-8 w-8 items-center justify-center rounded-full
        text-on-surface group-hover:text-primary"
      aria-hidden="true"
    >
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
        {#if active}
          <rect x="6" y="6" width="12" height="12" rx="2" />
        {:else}
          <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.500-4z" />
          <path d="M14 3.2v2.1a7 7 0 0 1 0 13.400v2.1a9 9 0 0 0 0-17.600z" />
        {/if}
      </svg>
    </span>
  </button>
{/if}
