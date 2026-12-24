import type { PersonTarget } from '../types/people';
import { currentConversation, onConversationChange } from './conversation-bus';

/** Panel de información del chat: visible cuando `open` y `jid` es el del chat activo. */
export const chatInfoPanel = $state({
  open: false, jid: null as string | null,
  /** Ficha de persona abierta encima de la información del chat. */
  person: null as PersonTarget | null,
});

/** Ficha de una persona desde la foto, el nombre, una mención, una cita o la lista de miembros. */
export function openPerson(jid: string, name: string, chatJid = currentConversation()?.jid ?? ''): void {
  if (!jid || !chatJid) return;
  openChatInfo(chatJid);
  chatInfoPanel.person = { jid, name, chatJid };
}

export function closePerson(): void {
  chatInfoPanel.person = null;
}

export function openChatInfo(jid: string): void {
  if (!jid) return;
  chatInfoPanel.person = null;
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
  chatInfoPanel.person = null;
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
