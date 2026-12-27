<script lang="ts">
  import { untrack } from 'svelte';
  import type { Message } from '../../../types/wa';
  import type { RichSendKind } from '../../../scripts/composer-types';
  import ContactPicker from './ContactPicker.svelte';
  import LocationDialog from './LocationDialog.svelte';
  import PollComposer from './PollComposer.svelte';
  import StickerPanel from './StickerPanel.svelte';

  interface Props {
    open: RichSendKind;
    token: number;
    chatJid: string;
    replyTo: string | null;
    onclose: () => void;
    /** Recibe la cita usada en ese envío y el token de esta apertura. */
    onsent: (message: Message, openedReplyId: string | null, token: number) => void;
  }
  let { open, token, chatJid, replyTo, onclose, onsent }: Props = $props();

  // Esta instancia vive una sola apertura: congela su cita y la consume tras
  // un primer envío correcto, para que los stickers siguientes vayan sin cita.
  const openedToken = untrack(() => token);
  let activeReply = $state<string | null>(untrack(() => replyTo));
  function send(message: Message): void {
    const usedReply = activeReply;
    onsent(message, usedReply, openedToken);
    activeReply = null;
  }
</script>

{#if open === 'poll'}
  <PollComposer {chatJid} replyTo={activeReply} {onclose} onsent={send} />
{:else if open === 'location'}
  <LocationDialog {chatJid} replyTo={activeReply} {onclose} onsent={send} />
{:else if open === 'contact'}
  <ContactPicker {chatJid} replyTo={activeReply} {onclose} onsent={send} />
{:else if open === 'sticker'}
  <StickerPanel {chatJid} replyTo={activeReply} {onclose} onsent={send} />
{/if}
