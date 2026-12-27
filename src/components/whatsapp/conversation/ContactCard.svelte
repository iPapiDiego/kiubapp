<script lang="ts">
  import type { Message } from '../../../types/wa';
  import type { ContactPhone } from '../../../types/rich';
  import { initialsFor } from '../../../scripts/chats-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  let feedback = $state('');
  let feedbackError = $state(false);

  const cards = $derived(message.contacts ?? []);

  function chatJidFor(phone: ContactPhone): string | null {
    const waId = (phone.wa_id ?? '').trim();
    return /^\d{8,15}$/.test(waId) ? `${waId}@s.whatsapp.net` : null;
  }

  async function copyNumber(number: string): Promise<void> {
    feedback = '';
    feedbackError = false;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard');
      await navigator.clipboard.writeText(number);
      feedback = 'Número copiado.';
    } catch {
      feedback = 'No se pudo copiar el número.';
      feedbackError = true;
    }
  }

  function openChat(phone: ContactPhone, name: string): void {
    const jid = chatJidFor(phone);
    if (!jid) return;
    window.dispatchEvent(new CustomEvent('wa-chat-open', { detail: { chatJid: jid, name } }));
  }
</script>

<section data-private aria-label="Contacto" class="flex w-full min-w-0 max-w-72 flex-col gap-gutter-sm text-on-surface">
  {#each cards as card, cardIndex (cardIndex)}
    <article class="flex min-w-0 flex-col gap-gutter-xs rounded-lg border border-glass-specular/70 p-gutter-sm">
      <div class="flex items-center gap-gutter-sm">
        <span
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary-container font-title text-title-md text-on-secondary-container"
          aria-hidden="true"
        >{initialsFor(card.name)}</span>
        <span class="flex min-w-0 flex-col">
          <span class="font-label text-label-sm text-on-surface-variant">Contacto</span>
          <span dir="auto" class="break-words font-label text-label-lg font-semibold">{card.name}</span>
        </span>
      </div>
      {#each card.phones as phone, phoneIndex (phoneIndex)}
        {@const jid = chatJidFor(phone)}
        <div class="flex min-w-0 flex-col gap-1 border-t border-glass-specular/60 pt-gutter-xs">
          <span dir="ltr" class="break-all font-body text-body-sm tabular-nums text-on-surface">{phone.number}</span>
          <div class="flex flex-wrap gap-gutter-xs">
            <button
              type="button"
              onclick={() => void copyNumber(phone.number)}
              class="inline-flex min-h-9 items-center gap-1 rounded-full border border-glass-specular/80 px-gutter-sm font-label text-label-sm text-primary hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon name="content_copy" class="h-4 w-4" />
              Copiar número
            </button>
            {#if jid}
              <button
                type="button"
                onclick={() => openChat(phone, card.name)}
                class="inline-flex min-h-9 items-center gap-1 rounded-full border border-glass-specular/80 px-gutter-sm font-label text-label-sm text-primary hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon name="chat" class="h-4 w-4" />
                Abrir chat
              </button>
            {/if}
          </div>
        </div>
      {/each}
    </article>
  {/each}
  {#if feedback}
    <p role={feedbackError ? 'alert' : 'status'} class="font-body text-body-sm {feedbackError ? 'text-error' : 'text-primary'}">
      {feedback}
    </p>
  {/if}
</section>
