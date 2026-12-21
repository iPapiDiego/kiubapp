<script lang="ts">
  import { onMount } from 'svelte';
  import { closeViewer, mediaUi } from '../../../scripts/conversation-media-state.svelte';

  const ICON = {
    close:
      'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 '
      + '17.59 19 19 17.59 13.41 12z',
  };
  let closeButton = $state<HTMLButtonElement | null>(null);

  onMount(() => {
    closeButton?.focus();
  });

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && mediaUi.viewer) closeViewer();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if mediaUi.viewer}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-page-margin">
    <button
      type="button"
      tabindex="-1"
      aria-label="Cerrar visor"
      class="absolute inset-0 cursor-default bg-scrim/70 backdrop-blur-md"
      onclick={closeViewer}
    ></button>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mediaUi.viewer.alt || 'Visor de imagen'}
      class="relative flex max-h-full max-w-full flex-col items-center gap-gutter-sm rounded-2xl
        border border-glass-specular/90 bg-surface-container-lowest/85 p-gutter-md shadow-lg
        backdrop-blur-xl"
    >
      <button
        bind:this={closeButton}
        type="button"
        aria-label="Cerrar visor"
        title="Cerrar visor"
        onclick={closeViewer}
        class="absolute -right-3 -top-3 inline-flex h-9 w-9 items-center justify-center
          rounded-full border border-glass-specular/90 bg-surface-container-lowest text-on-surface
          shadow-md hover:bg-surface-container-high"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.close} />
        </svg>
      </button>
      <img
        src={mediaUi.viewer.url}
        alt={mediaUi.viewer.alt}
        class="max-h-[70vh] max-w-[80vw] rounded-xl object-contain"
      />
      <p class="max-w-md truncate font-body text-body-sm text-on-surface-variant">
        {mediaUi.viewer.alt}
      </p>
    </div>
  </div>
{/if}
