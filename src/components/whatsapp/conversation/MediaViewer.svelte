<script lang="ts">
  import { onMount } from 'svelte';
  import { closeViewer, mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import Icon from '../../ui/Icon.svelte';

  let closeButton = $state<HTMLButtonElement | null>(null);
  let failed = $state(false);

  $effect(() => {
    void mediaUi.viewer;
    failed = false;
  });

  onMount(() => {
    closeButton?.focus();
  });

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && mediaUi.viewer) closeViewer();
  }

  function imageFailed(): void {
    failed = true;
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
      class="glass-menu relative flex max-h-full max-w-full flex-col items-center gap-gutter-sm
        rounded-2xl p-gutter-md"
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
        <Icon name="close" class="h-5 w-5" />
      </button>
      {#if failed}
        <div
          role="alert"
          class="flex h-48 w-72 max-w-[80vw] flex-col items-center justify-center gap-gutter-xs
            rounded-xl border border-glass-specular/80 bg-surface-container-lowest/60
            p-gutter-md text-center"
        >
          <span class="font-body text-body-sm text-error">No se pudo mostrar la imagen</span>
        </div>
      {:else}
        <img
          src={mediaUi.viewer.url}
          alt={mediaUi.viewer.alt}
          onerror={imageFailed}
          class="max-h-[70vh] max-w-[80vw] rounded-xl object-contain"
        />
      {/if}
      <p class="max-w-md truncate font-body text-body-sm text-on-surface-variant">
        {mediaUi.viewer.alt}
      </p>
    </div>
  </div>
{/if}
