<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { chatInfoPanel, openChatInfo, toggleChatInfo } from '../../../scripts/chat-info-panel.svelte';
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { initialsFor } from '../../../scripts/chats-logic';
  import type { ContextMenuItem } from '../../../scripts/context-menu';
  import type { ChatSelection } from '../../../scripts/conversation-bus';
  import { statusPresence } from '../../../scripts/status-presence.svelte';
  import { statusActionLabel, statusRingClass } from '../../../scripts/status-presence-logic';
  import { openStatusFromChat } from '../../../scripts/status-open';
  import ContextMenu from '../../ui/ContextMenu.svelte';
  import Icon from '../../ui/Icon.svelte';

  interface Props { chat: ChatSelection; avatar: string | null; online: boolean; status: string }
  let { chat, avatar, online, status }: Props = $props();
  const native = isTauriRuntime();
  let menu = $state<{ x: number; y: number } | null>(null);
  let photoEl = $state<HTMLElement | null>(null);
  const expanded = $derived(chatInfoPanel.open && chatInfoPanel.jid === chat.jid);
  const tone = $derived(statusPresence.tone(chat.jid));
  const ringClass = $derived(statusRingClass(tone));
  const items = $derived<ContextMenuItem[]>([
    ...(avatar || !native
      ? [{ id: 'photo', label: 'Ver foto', icon: 'photo_library' as const,
          onselect: () => void chatMediaViewer.openPhoto(chat.jid, chat.name) }]
      : []),
    ...(tone
      ? [{ id: 'status', label: 'Ver estado', icon: 'donut_large' as const,
          onselect: () => openStatusFromChat(chat.jid, photoEl) }]
      : []),
    { id: 'info', label: 'Ver información', icon: 'info', onselect: () => openChatInfo(chat.jid) },
  ]);

  onMount(() => {
    statusPresence.start();
  });

  function openMenu(event: MouseEvent): void {
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    menu = event.clientX || event.clientY
      ? { x: event.clientX, y: event.clientY }
      : { x: box.left, y: box.bottom };
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    menu = { x: box.left, y: box.bottom };
  }

  function onPhotoClick(event: MouseEvent): void {
    // Con estado, la foto abre su estado; sin estado sigue abriendo la información.
    if (tone) {
      openStatusFromChat(chat.jid, event.currentTarget as HTMLElement);
      return;
    }
    toggleChatInfo(chat.jid);
  }
</script>

<div data-private class="flex min-w-0 items-center gap-gutter-md @max-[480px]:gap-gutter-xs">
  <div class="relative shrink-0" bind:this={photoEl}>
    <div class="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full @max-[480px]:h-10 @max-[480px]:w-10
      border-2 border-glass-specular shadow-sm {ringClass}
      {chat.kind === 'group'
        ? 'bg-primary-container text-on-primary-container'
        : 'bg-secondary-container text-on-secondary-container'}">
      {#if avatar}
        <img src={avatar} alt="" class="h-full w-full object-cover" />
      {:else}
        <span class="font-title text-title-md">{initialsFor(chat.name)}</span>
      {/if}
    </div>
    {#if online}
      <span class="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-whatsapp-accent
        border-2 border-surface-container-lowest" role="img" aria-label="En línea"></span>
    {/if}
    <button type="button"
      aria-label={tone ? statusActionLabel(chat.name, tone) : 'Información del chat'}
      aria-expanded={tone ? undefined : expanded}
      title={tone ? 'Ver estado' : 'Información del chat'}
      onclick={onPhotoClick} oncontextmenu={openMenu} onkeydown={onKey}
      class="absolute inset-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"></button>
  </div>
  <div class="flex min-w-0 flex-col">
    <div class="flex items-center gap-gutter-xs">
      <h2 class="min-w-0 font-title text-title-lg text-on-surface">
        <button type="button" aria-expanded={expanded} onclick={() => toggleChatInfo(chat.jid)}
          class="block max-w-full truncate rounded text-left focus-visible:outline-2 focus-visible:outline-primary">{chat.name}</button>
      </h2>
      {#if chat.kind !== 'channel'}
        <Icon name="verified_user" class="h-4 w-4 text-primary" label="Cifrado de extremo a extremo" />
      {/if}
    </div>
    {#if status}
      <p class="truncate font-body text-body-sm text-primary">{status}</p>
    {/if}
  </div>
</div>

<ContextMenu open={menu !== null} x={menu?.x ?? 0} y={menu?.y ?? 0} {items}
  label="Opciones de la foto de perfil" onclose={() => (menu = null)} />
