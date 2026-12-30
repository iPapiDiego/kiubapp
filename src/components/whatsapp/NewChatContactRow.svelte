<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../lib/platform';
  import { observeNewChatAvatar } from '../../scripts/new-chat-avatar';
  import { initialsFor } from '../../scripts/chats-logic';
  import type { NewChatContact } from '../../types/new-chat';

  let { contact, index, onopen }: { contact: NewChatContact; index: number; onopen: (jid: string, name: string) => void } = $props();
  let node = $state<HTMLButtonElement | null>(null);
  let photo = $state<string | null>(null);
  onMount(() => {
    if (!node) return;
    return observeNewChatAvatar(node, contact.jid, isTauriRuntime(), (value) => { photo = value; });
  });
</script>

<button bind:this={node} data-private data-contact-index={index} type="button" onclick={() => onopen(contact.jid, contact.name)}
  class="chat-row flex h-full w-full items-center gap-gutter-sm rounded-lg border border-transparent px-gutter-md py-gutter-sm text-left text-on-surface hover:bg-surface-container-lowest/50 focus-visible:outline-2 focus-visible:outline-primary">
  <span data-avatar={photo ? 'photo' : 'none'} class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-glass-specular/90 bg-secondary-container font-title text-title-md text-on-secondary-container">
    {#if photo}<img src={photo} alt="" decoding="async" class="h-full w-full object-cover" />{:else}{initialsFor(contact.name)}{/if}
  </span>
  <span class="min-w-0"><span class="block truncate">{contact.name}</span>{#if contact.phone}<span class="block truncate text-on-surface-variant">{contact.phone}</span>{/if}</span>
</button>
