<script lang="ts">
  import type { VoiceRecorderController } from '../../../scripts/voice-recorder.svelte';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    pasteError: string;
    voice: VoiceRecorderController;
    ondismisspaste: () => void;
  }
  let { pasteError, voice, ondismisspaste }: Props = $props();
</script>

{#if pasteError}
  <div role="alert" class="mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl border border-error/40 bg-error-container/90 py-1 pl-gutter-md pr-gutter-xs text-on-error-container shadow-sm"><span data-private class="min-w-0 flex-1 font-body text-body-sm text-pretty">{pasteError}</span><button type="button" aria-label="Descartar aviso" onclick={() => ondismisspaste()} class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-error-container hover:bg-error/15"><Icon name="close" class="h-4 w-4" /></button></div>
{/if}
{#if voice.errorMessage}
  <div
    role="alert"
    class="mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl border
      border-error/40 bg-error-container/90 py-1 pl-gutter-md pr-gutter-xs
      text-on-error-container shadow-sm"
  >
    <span data-private class="min-w-0 flex-1 font-body text-body-sm text-pretty">{voice.errorMessage}</span>
    {#if voice.canDismissError}
      <button
        type="button"
        aria-label="Descartar aviso"
        title="Descartar aviso"
        onclick={() => voice.dismissError()}
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full
          text-on-error-container transition-colors duration-state-change hover:bg-error/15"
      >
        <Icon name="close" class="h-4 w-4" />
      </button>
    {/if}
  </div>
{/if}
