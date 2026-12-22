<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../lib/platform';
  import { waChatAction } from '../../lib/tauri/wa';
  import type { ChatActionKind } from '../../types/wa';
  import { chatMenuItems, runChatAction } from '../../scripts/chat-actions';
  import { openChatInfo } from '../../scripts/chat-info-panel.svelte';
  import { chatMenu, closeChatMenu } from '../../scripts/chat-menu.svelte';
  import { getChatsStore } from '../../scripts/chats-store.svelte';
  import { chatMediaViewer } from '../../scripts/chat-media-viewer';
  import { currentConversation, onConversationChange } from '../../scripts/conversation-bus';
  import { mediaUi } from '../../scripts/conversation-media-state.svelte';
  import ContextMenu from '../ui/ContextMenu.svelte';
  import MediaViewer from './conversation/MediaViewer.svelte';

  const ERROR_MS = 5000;
  const native = isTauriRuntime();
  const store = getChatsStore(native);
  const connected = (): boolean => !native || document.documentElement.dataset.waState === 'connected';

  let online = $state(connected());
  let notice = $state('');
  let conversationOpen = $state(currentConversation() !== null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const target = $derived(chatMenu.target);
  const chat = $derived(target ? (store.findChat(target.chat.jid) ?? target.chat) : null);
  const items = $derived.by(() => {
    if (!target || !chat) return [];
    const { jid, name } = chat;
    return chatMenuItems(chat, {
      online,
      onopen: target.onopen,
      onphoto: target.photo ? () => void chatMediaViewer.openPhoto(jid, name) : undefined,
      oninfo: () => void openChatInfo(jid),
      onaction: (action, durationS) => void run(jid, action, durationS),
    });
  });

  async function run(jid: string, action: ChatActionKind, durationS: number | null): Promise<void> {
    notice = '';
    const done = await runChatAction({
      jid,
      action,
      durationS,
      find: store.findChat,
      send: native ? waChatAction : null,
    });
    if (!done) warn('No se pudo aplicar el cambio en WhatsApp. Se ha deshecho.');
  }

  function warn(text: string): void {
    notice = text;
    clearTimeout(timer);
    timer = setTimeout(() => { notice = ''; }, ERROR_MS);
  }

  /** Shift+F10 y la tecla de menú actúan sobre la fila activa de la lista enfocada. */
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const id = document.activeElement?.getAttribute('aria-activedescendant');
    const row = id ? document.getElementById(id) : null;
    if (!row?.classList.contains('chat-row')) return;
    event.preventDefault();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }

  /** El panel de chats puede estar oculto: el aviso vive en `body`. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  onMount(() => {
    const onState = (): void => {
      // El estado se publica en <html> antes o justo después del evento.
      queueMicrotask(() => { online = connected(); });
    };
    window.addEventListener('wa-state-change', onState);
    window.addEventListener('keydown', onKey);
    onState();
    const stopSelection = onConversationChange((value) => { conversationOpen = value !== null; });
    // Si el visor no llegó a abrirse, el fallo se avisa aquí.
    const stopViewer = chatMediaViewer.subscribe((state) => {
      if (state.error && !mediaUi.viewer) warn(state.error);
    });
    return () => {
      stopSelection();
      stopViewer();
      window.removeEventListener('wa-state-change', onState);
      window.removeEventListener('keydown', onKey);
      clearTimeout(timer);
      closeChatMenu();
    };
  });
</script>

<ContextMenu
  open={target !== null}
  x={target?.x ?? 0}
  y={target?.y ?? 0}
  {items}
  label="Opciones del chat"
  onclose={closeChatMenu}
/>

<!-- Sin conversación abierta nadie más monta el visor. -->
{#if !conversationOpen}
  <MediaViewer />
{/if}

{#if notice}
  <p use:teleport role="alert" class="glass-menu fixed bottom-4 left-20 z-50 max-w-xs rounded-xl px-gutter-md
    py-gutter-sm font-body text-body-sm text-error">
    {notice}
  </p>
{/if}

<style>
  /* El contenedor de una lista de chats nunca muestra aro: el foco se marca en la fila. */
  :global([role='listbox']:has(.chat-row)),
  :global([role='listbox']:has(.chat-row):focus-visible) {
    outline: none;
  }
</style>
