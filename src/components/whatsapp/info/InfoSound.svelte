<script lang="ts">
  import { onMount } from 'svelte';
  import { detailsStore } from '../../../scripts/notification-details-store.svelte';
  import type { Chat } from '../../../types/wa';
  import SoundSelect from '../settings/SoundSelect.svelte';

  let { chat }: { chat: Chat } = $props();
  const current = $derived(detailsStore.view?.details.chatSounds[chat.jid] ?? '');
  onMount(() => detailsStore.load());
</script>

{#if detailsStore.view}
  <div class="flex w-full flex-col items-center gap-gutter-xs">
    <p class="font-label text-label-md text-on-surface-variant">Sonido de este chat</p>
    <SoundSelect kind={chat.kind === 'group' ? 'groups' : 'direct'} label="este chat" value={current}
      fallback="El de Ajustes" stretch onchange={(sound) => void detailsStore.setChatSound(chat.jid, sound || null)} />
    {#if detailsStore.error}
      <p role="alert" class="text-center font-body text-body-sm text-error">{detailsStore.error}</p>
    {/if}
  </div>
{/if}
