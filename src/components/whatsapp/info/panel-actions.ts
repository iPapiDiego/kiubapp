import { closeChatInfo } from '../../../scripts/chat-info-panel.svelte';
import { requestMessageJump, type ChatSearchDetail } from '../../../scripts/conversation-bus';
import { infoPanelFloatsFor } from '../../../scripts/info-panel-layout';

export const CHAT_SEARCH_EVENT = 'wa-chat-search';

/** Si la información flota en un panel estrecho, tapa la conversación: se cierra para ver el resultado. */
function uncover(): void {
  const panel = typeof document === 'undefined'
    ? null
    : document.querySelector('aside.chat-info:not([data-ghost])');
  if (panel && infoPanelFloatsFor(panel)) closeChatInfo();
}

export function jumpFromPanel(messageId: string, jid?: string): void {
  uncover();
  requestMessageJump(messageId, jid);
}

export function searchInChat(jid?: string): void {
  uncover();
  window.dispatchEvent(jid
    ? new CustomEvent<ChatSearchDetail>(CHAT_SEARCH_EVENT, { detail: { jid } })
    : new CustomEvent(CHAT_SEARCH_EVENT));
}

/** Abre el chat de un grupo o de una persona; el nombre sirve si aún no hay conversación. */
export function openChatByJid(jid: string, name: string): void {
  closeChatInfo();
  window.dispatchEvent(new CustomEvent('wa-chat-open', { detail: { chatJid: jid, name } }));
}

export const ROW = 'flex min-h-11 w-full items-center gap-gutter-md rounded-2xl px-gutter-sm text-left '
  + 'font-body text-body-md text-on-surface';
export const PRESSABLE = ' hover:bg-surface-container-high/50 focus-visible:outline-2 focus-visible:outline-primary';
