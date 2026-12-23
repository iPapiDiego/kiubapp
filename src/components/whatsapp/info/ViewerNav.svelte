<script lang="ts">
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import Icon from '../../ui/Icon.svelte';

  /** Flechas y Guardar como del visor; va dentro del diálogo de MediaViewer. */
  const mine = $derived($chatMediaViewer.url !== null && mediaUi.viewer?.url === $chatMediaViewer.url);
  const BUTTON = 'inline-flex h-11 min-w-11 items-center justify-center gap-gutter-xs rounded-full '
    + 'border border-glass-specular/90 glass-tint px-gutter-md text-on-surface shadow-md '
    + 'hover:bg-surface-container-high disabled:cursor-default disabled:opacity-40 '
    + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

  function onKey(event: KeyboardEvent): void {
    if (!mine || event.defaultPrevented || event.target instanceof HTMLVideoElement) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    void chatMediaViewer.step(event.key === 'ArrowLeft' ? -1 : 1);
  }
</script>

<svelte:window onkeydown={onKey} />

{#if mine}
  <div class="flex items-center gap-gutter-sm">
    <button type="button" class={BUTTON} aria-label="Anterior" title="Anterior"
      disabled={!$chatMediaViewer.hasPrev} onclick={() => void chatMediaViewer.step(-1)}>
      <Icon name="chevron_right" class="h-5 w-5 rotate-180" />
    </button>
    {#if $chatMediaViewer.canSave}
      <button type="button" class={BUTTON} onclick={() => void chatMediaViewer.save()}>
        <span class="font-label text-label-md">Guardar como</span>
      </button>
    {/if}
    <button type="button" class={BUTTON} aria-label="Siguiente" title="Siguiente"
      disabled={!$chatMediaViewer.hasNext} onclick={() => void chatMediaViewer.step(1)}>
      <Icon name="chevron_right" class="h-5 w-5" />
    </button>
  </div>
  {#if $chatMediaViewer.error}
    <p role="alert" class="font-body text-body-sm text-error">{$chatMediaViewer.error}</p>
  {/if}
{/if}
