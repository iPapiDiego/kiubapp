<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../lib/platform';
  import { waChatAction } from '../../lib/tauri/wa';
  import type { ChatActionKind } from '../../types/wa';
  import { chatMenuItems, runChatAction } from '../../scripts/chat-actions';
  import { openChatInfo } from '../../scripts/chat-info-panel.svelte';
  import { chatMenu, closeChatMenu } from '../../scripts/chat-menu.svelte';
  import { getChatsStore } from '../../scripts/chats-store.svelte';
  import { statusPresence } from '../../scripts/status-presence.svelte';
  import { openStatusFromChat } from '../../scripts/status-open';
  import { chatMediaViewer } from '../../scripts/chat-media-viewer';
  import { openBeside } from '../../scripts/conversation-bus';
  import { panelUi } from '../../scripts/conversation-panels.svelte';
  import { SPLIT_ENABLED } from '../../scripts/split-flags';
  import { mediaUi } from '../../scripts/conversation-media-state.svelte';
  import ContextMenu from '../ui/ContextMenu.svelte';
  import MediaViewer from './conversation/MediaViewer.svelte';

  const ERROR_MS = 5000;
  const native = isTauriRuntime();
  const store = getChatsStore(native);
  const connected = (): boolean => !native || document.documentElement.dataset.waState === 'connected';

  let online = $state(connected());
  let notice = $state('');
  const conversationOpen = $derived(panelUi.left !== null || panelUi.right !== null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const target = $derived(chatMenu.target);
  const chat = $derived(target ? (store.findChat(target.chat.jid) ?? target.chat) : null);
  const hasStatus = $derived(chat ? statusPresence.tone(chat.jid) !== null : false);
  /** Ya abierto en cualquiera de los paneles: se omite la opción lateral. */
  const alreadyOpen = $derived(chat !== null && (panelUi.left?.jid === chat.jid || panelUi.right?.jid === chat.jid));
  const items = $derived.by(() => {
    if (!target || !chat) return [];
    const { jid, name, kind, archived } = chat;
    const origin = target.origin ?? null;
    return chatMenuItems(chat, {
      online,
      onopen: target.onopen,
      onstatus: hasStatus ? () => openStatusFromChat(jid, origin) : undefined,
      onphoto: target.photo ? () => void chatMediaViewer.openPhoto(jid, name) : undefined,
      oninfo: () => void openChatInfo(jid),
      onopenbeside: SPLIT_ENABLED && !alreadyOpen
        ? () => openBeside({ jid, name, kind, archived })
        : undefined,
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
    const active = document.activeElement;
    const id = active?.getAttribute('aria-activedescendant');
    const row = active instanceof HTMLElement && active.classList.contains('chat-row')
      ? active
      : id ? document.getElementById(id) : null;
    if (!row?.classList.contains('chat-row')) return;
    event.preventDefault();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  }

  /** Al cerrar con teclado, el foco vuelve a la fila que abrió el menú. */
  function closeMenu(): void {
    const focusRow = chatMenu.target?.returnFocus ?? null;
    closeChatMenu();
    if (focusRow?.isConnected) focusRow.focus({ preventScroll: true });
  }

  /** El panel de chats puede estar oculto: el aviso vive en `body`. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  onMount(() => {
    statusPresence.start();
    const onState = (): void => {
      // El estado se publica en <html> antes o justo después del evento.
      queueMicrotask(() => { online = connected(); });
    };
    window.addEventListener('wa-state-change', onState);
    window.addEventListener('keydown', onKey);
    onState();
    // Si el visor no llegó a abrirse, el fallo se avisa aquí.
    const stopViewer = chatMediaViewer.subscribe((state) => {
      if (state.error && !mediaUi.viewer) warn(state.error);
    });
    return () => {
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
  onclose={closeMenu}
/>

<!-- Sin conversación abierta nadie más monta el visor. -->
{#if !conversationOpen}
  <MediaViewer />
{/if}

{#if notice}
  <p use:teleport role="alert" data-private class="glass-menu fixed bottom-4 left-20 z-50 max-w-xs rounded-xl px-gutter-md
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
