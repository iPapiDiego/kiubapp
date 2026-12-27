<script lang="ts">
  import type { Message } from '../../../types/wa';
  import type { Sticker } from '../../../types/rich';
  import { clientIdFromMessageId } from '../../../scripts/conversation-outbox';
  import { isRichBubbleMessage } from '../../../scripts/rich-message';
  import { retryRichMessage, richErrorMessage } from '../../../scripts/rich-send';
  import { waStickerSaveMessage, waStickerSetSaved } from '../../../lib/tauri/rich';
  import Icon from '../../ui/Icon.svelte';
  import ContactCard from './ContactCard.svelte';
  import LocationCard from './LocationCard.svelte';
  import PollCard from './PollCard.svelte';
  import StickerMedia from './StickerMedia.svelte';

  interface Props {
    message: Message;
    readOnly?: boolean;
    retrying?: boolean;
    onvoted?: (message: Message) => void;
  }
  let { message, readOnly = false, retrying = false, onvoted }: Props = $props();

  let savedSticker = $state<Sticker | null>(null);
  let stickerBusy = $state(false);
  let stickerNotice = $state('');
  let stickerError = $state('');
  let retryingRich = $state(false);
  let retryError = $state('');
  let retryToken = 0;

  const richKind = $derived.by(() => {
    if (!isRichBubbleMessage(message)) return '';
    if (message.kind === 'sticker') return 'sticker';
    return message.kind;
  });
  const canSaveSticker = $derived(
    message.kind === 'sticker' && !message.from_me && message.media !== null
      && message.status !== 'pending' && message.status !== 'failed',
  );
  const clientId = $derived(clientIdFromMessageId(message.id));
  const canRetry = $derived(
    message.from_me && message.status === 'failed' && Boolean(clientId)
      && (richKind !== '' || message.kind === 'sticker'),
  );

  async function toggleSaveSticker(): Promise<void> {
    if (!canSaveSticker || stickerBusy) return;
    stickerBusy = true;
    stickerNotice = '';
    stickerError = '';
    try {
      if (savedSticker) {
        await waStickerSetSaved(savedSticker.id, false);
        savedSticker = null;
        stickerNotice = 'Sticker quitado de guardados.';
      } else {
        const saved = await waStickerSaveMessage(message.chat_jid, message.id);
        savedSticker = saved;
        stickerNotice = 'Sticker guardado.';
      }
    } catch (error) {
      stickerError = richErrorMessage(error, 'No se pudo guardar el sticker.');
    } finally {
      stickerBusy = false;
    }
  }

  async function retryRich(): Promise<void> {
    const id = clientId;
    if (!canRetry || !id || retryingRich || retrying) return;
    const token = ++retryToken;
    retryingRich = true;
    retryError = '';
    try {
      await retryRichMessage(message.chat_jid, id);
    } catch (error) {
      if (token === retryToken) {
        retryError = richErrorMessage(error, 'No se pudo reenviar. Inténtalo de nuevo.');
      }
    } finally {
      if (token === retryToken) retryingRich = false;
    }
  }
</script>

{#if richKind === 'poll'}
  <PollCard {message} {readOnly} {onvoted} />
{:else if richKind === 'location'}
  <LocationCard {message} />
{:else if richKind === 'contact'}
  <ContactCard {message} />
{:else if richKind === 'sticker'}
  <div class="relative flex flex-col items-end gap-gutter-xs">
    <StickerMedia {message} />
    {#if canSaveSticker}
      <div class="flex flex-col items-end gap-0.5">
        <button
          type="button"
          disabled={stickerBusy}
          aria-pressed={savedSticker !== null}
          onclick={() => void toggleSaveSticker()}
          class="inline-flex min-h-8 items-center gap-1 rounded-full border border-glass-specular/80
            bg-surface-container-lowest/70 px-gutter-sm font-label text-label-sm text-primary
            shadow-sm transition-colors duration-state-change hover:bg-surface-container-high
            focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
            disabled:opacity-60"
        >
          <Icon name={savedSticker ? 'star_fill' : 'star'} class="h-4 w-4" />
          {savedSticker ? 'Quitar de guardados' : 'Guardar sticker'}
        </button>
        {#if stickerNotice}
          <span role="status" class="font-body text-body-sm text-primary">{stickerNotice}</span>
        {/if}
        {#if stickerError}
          <span role="alert" class="font-body text-body-sm text-error">{stickerError}</span>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if canRetry}
  <div
    role="status"
    class="mt-gutter-xs inline-flex flex-wrap items-center gap-1 rounded-full bg-error-container px-2 py-0.5 text-body-sm text-on-error-container"
  >
    <Icon name="error" class="h-4 w-4 shrink-0" />
    <span>No se envió</span>
    <button
      type="button"
      disabled={retryingRich || retrying}
      onclick={() => void retryRich()}
      class="min-h-9 rounded-full px-2 font-label underline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
    >{retryingRich ? 'Reenviando…' : 'Reintentar'}</button>
  </div>
{/if}
{#if retryError}
  <p role="alert" class="mt-0.5 px-2 font-body text-body-sm text-error">{retryError}</p>
{/if}
