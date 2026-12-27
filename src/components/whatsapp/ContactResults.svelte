<script lang="ts">
  import type { Chat } from '../../types/wa';
  import { initialsFor } from '../../scripts/chats-logic';

  interface Props {
    contacts: Chat[];
    selectedJid: string | null;
    onselect: (jid: string) => void;
  }
  let { contacts, selectedJid, onselect }: Props = $props();
</script>

{#if contacts.length > 0}
  <section
    aria-label="Contactos"
    class="flex max-h-56 shrink-0 flex-col gap-gutter-xs overflow-hidden border-t
      border-glass-specular/60 pt-gutter-sm"
  >
    <h2 class="px-gutter-xs font-label text-label-sm text-on-surface-variant">Contactos</h2>
    <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
      {#each contacts as contact (contact.jid)}
        <button
          type="button"
          data-private
          onclick={() => onselect(contact.jid)}
          class="flex w-full select-none items-center gap-gutter-md rounded-lg border p-gutter-sm
            text-left transition-colors duration-state-change
            {selectedJid === contact.jid
              ? 'glass-row-active'
              : 'border-transparent hover:border-glass-specular/70 hover:bg-surface-container-lowest/50'}"
        >
          <span
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2
              border-glass-specular/90 bg-secondary-container font-title text-title-md
              text-on-secondary-container shadow-sm"
          >{initialsFor(contact.name)}</span>
          <span class="min-w-0 flex-1 truncate font-title text-title-md text-on-surface">
            {contact.name}
          </span>
        </button>
      {/each}
    </div>
  </section>
{/if}
