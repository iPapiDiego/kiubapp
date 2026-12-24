<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { clientIdFromMessageId } from '../../../scripts/conversation-outbox';
  import Icon from '../../ui/Icon.svelte';

  interface Props { message: Message; retrying: boolean; onretry: (message: Message) => void }
  let { message, retrying, onretry }: Props = $props();
</script>

{#if message.from_me && message.kind === 'text' && (message.status === 'failed' || (message.status === 'pending' && retrying))}
  <div role="status" class="inline-flex items-center gap-1 rounded-full bg-error-container px-2 text-on-error-container text-body-sm">
    {#if message.status === 'failed'}<Icon name="error" class="h-4 w-4" /><span>No se envió</span>{/if}
    {#if clientIdFromMessageId(message.id)}
      <button type="button" disabled={message.status === 'pending'} onclick={() => onretry(message)} class="min-h-9 rounded-full px-2 font-label underline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60">{message.status === 'pending' ? 'Enviando…' : 'Reintentar'}</button>
    {/if}
  </div>
{/if}
