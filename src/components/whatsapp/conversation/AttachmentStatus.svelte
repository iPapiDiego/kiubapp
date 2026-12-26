<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { uploads } from '../../../scripts/conversation-media-actions';
  import { attachmentFailureText } from '../../../scripts/attachment-errors';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    onretry: (message: Message) => void;
  }
  let { message, onretry }: Props = $props();

  const BUTTON = 'min-h-9 rounded-full px-2 font-label underline '
    + 'focus-visible:outline-2 focus-visible:outline-primary';
  // Los reenvíos fallidos se reintentan desde el sidecar, también notas de voz y stickers.
  const attachment = $derived(message.from_me
    && (['image', 'video', 'audio', 'document'].includes(message.kind)
      || Boolean(message.forwarded) && ['voice', 'sticker'].includes(message.kind)));
  const resendable = $derived(Boolean(message.forwarded) && !uploads.has(message.id));
  const retryable = $derived(message.status === 'failed' && (uploads.has(message.id) || resendable));
  const failure = $derived(attachmentFailureText(message.kind, message.failure));

  function discard(): void {
    window.dispatchEvent(new CustomEvent('wa-attachment-discard', { detail: message }));
  }
</script>

{#if attachment && message.status === 'pending'}
  <div role="progressbar" aria-label="Enviando archivo" class="upload-track">
    <span class="upload-bar"></span>
  </div>
{:else if attachment && retryable}
  <div role="status" class="inline-flex items-center gap-1 rounded-full bg-error-container px-2
    text-body-sm text-on-error-container">
    <Icon name="error" class="h-4 w-4" /><span>{failure ?? 'No se envió'}</span>
    <button type="button" class={BUTTON} onclick={() => onretry(message)}>Reintentar</button>
    {#if !resendable}<button type="button" class={BUTTON} onclick={discard}>Descartar</button>{/if}
  </div>
{/if}

<style>
  .upload-track {
    width: 10rem;
    height: 4px;
    overflow: hidden;
    border-radius: 9999px;
    background: var(--color-surface-container-high);
  }

  .upload-bar {
    display: block;
    width: 40%;
    height: 100%;
    border-radius: inherit;
    background: var(--color-primary);
    animation: upload-slide 1.1s ease-in-out infinite;
  }

  @keyframes upload-slide {
    from { transform: translateX(-100%); }
    to { transform: translateX(250%); }
  }

  @media (prefers-reduced-motion: reduce) {
    .upload-bar {
      width: 100%;
      opacity: 0.6;
      animation: none;
    }
  }
</style>
