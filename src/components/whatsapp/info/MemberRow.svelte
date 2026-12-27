<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { authorPhotos } from '../../../scripts/author-photo';
  import { subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { memberName } from '../../../scripts/people-logic';
  import type { Participant } from '../../../types/people';

  interface Props {
    member: Participant;
    role: string | null;
    height: number;
    tabindex: number;
    onopen: () => void;
    onfocus: () => void;
  }
  let { member, role, height, tabindex, onopen, onfocus }: Props = $props();
  let photo = $state('');
  const name = $derived(memberName(member));
  const phone = $derived(member.phone && member.phone !== name ? member.phone : '');

  // Solo las filas montadas (visibles) piden foto, por la cola compartida.
  onMount(() => {
    if (!isTauriRuntime() || member.me) return;
    const stop = subscribeChatAvatar(member.jid, (png) => { photo = png ?? ''; });
    const cancel = authorPhotos.request(member.jid, (png) => { photo = png; });
    return () => { cancel(); stop(); };
  });
</script>

<button type="button" data-private data-member={member.jid} {tabindex} {onfocus} onclick={onopen} style="height: {height}px"
  class="flex w-full items-center gap-gutter-sm rounded-2xl px-gutter-xs text-left text-on-surface
    hover:bg-surface-container-high/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
  <span aria-hidden="true" class="inline-flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden
    rounded-full bg-surface-container-highest font-label text-label-md">
    {#if photo}<img src={photo} alt="" class="h-full w-full object-cover" />{:else}{initialsFor(name)}{/if}
  </span>
  <span class="flex min-w-0 flex-1 flex-col">
    <span dir="auto" class="truncate font-body text-body-md" title={name}>{name}</span>
    {#if phone}<span class="truncate font-body text-body-sm text-on-surface-variant">{phone}</span>{/if}
  </span>
  {#if role}
    <span class="shrink-0 rounded-full bg-primary-container px-gutter-sm font-label text-label-sm
      text-on-primary-container">{role === 'Administrador' ? 'Admin' : 'Creador'}<span class="sr-only">
      {role === 'Administrador' ? '(administrador)' : '(creador del grupo)'}</span></span>
  {/if}
</button>
