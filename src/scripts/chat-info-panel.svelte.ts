import { currentConversation, onConversationChange } from './conversation-bus';

/** Panel de información del chat: visible cuando `open` y `jid` es el del chat activo. */
export const chatInfoPanel = $state({ open: false, jid: null as string | null });

export function openChatInfo(jid: string): void {
  if (!jid) return;
  chatInfoPanel.jid = jid;
  chatInfoPanel.open = true;
  // Desde el menú de la lista el chat puede no estar abierto: se abre para mostrar el panel.
  if (currentConversation()?.jid !== jid && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('wa-chat-open', { detail: { chatJid: jid } }));
  }
}

export function closeChatInfo(): void {
  chatInfoPanel.open = false;
  chatInfoPanel.jid = null;
}

export function toggleChatInfo(jid: string): void {
  if (chatInfoPanel.open && chatInfoPanel.jid === jid) closeChatInfo();
  else openChatInfo(jid);
}

/** Cambiar a otra conversación cierra el panel. */
onConversationChange((value) => {
  if (chatInfoPanel.open && value?.jid !== chatInfoPanel.jid) closeChatInfo();
});

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) closeChatInfo();
  });
}
