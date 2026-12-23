import type { Chat } from '../types/wa';

export interface ChatSelection {
  jid: string;
  name: string;
  kind: Chat['kind'];
  /** Indica si la conversación abierta pertenece a Archivados. */
  archived?: boolean;
}

type Listener = (value: ChatSelection | null) => void;
type UnarchiveListener = (jid: string) => void;

/** Vista visible de la columna de chats: lista normal o Archivados. */
export type ChatPanelView = 'list' | 'archived';
type PanelViewListener = (view: ChatPanelView) => void;

let current: ChatSelection | null = null;
const listeners = new Set<Listener>();
const unarchiveListeners = new Set<UnarchiveListener>();
let panelView: ChatPanelView = 'list';
const panelViewListeners = new Set<PanelViewListener>();

function same(a: ChatSelection | null, b: ChatSelection | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.jid === b.jid &&
    a.name === b.name &&
    a.kind === b.kind &&
    Boolean(a.archived) === Boolean(b.archived)
  );
}

/** Selección compartida entre la lista de chats y el panel de conversación. */
export function selectConversation(value: ChatSelection | null): void {
  if (same(current, value)) return;
  current = value;
  listeners.forEach((listener) => listener(value));
}

export function currentConversation(): ChatSelection | null {
  return current;
}

export function onConversationChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Pide a la lista de chats desarchivar la conversación abierta. */
export function requestUnarchive(jid: string): void {
  unarchiveListeners.forEach((listener) => listener(jid));
}

export function onUnarchiveRequest(listener: UnarchiveListener): () => void {
  unarchiveListeners.add(listener);
  return () => {
    unarchiveListeners.delete(listener);
  };
}

type MessageJumpListener = (messageId: string) => void;
const messageJumpListeners = new Set<MessageJumpListener>();

/** Pide a la conversación activa saltar al mensaje citado. */
export function requestMessageJump(messageId: string): void {
  messageJumpListeners.forEach((listener) => listener(messageId));
}

export function onMessageJump(listener: MessageJumpListener): () => void {
  messageJumpListeners.add(listener);
  return () => {
    messageJumpListeners.delete(listener);
  };
}

/** Vista actual de la columna de chats (compartida entre la barra lateral y la lista). */
export function chatPanelView(): ChatPanelView {
  return panelView;
}

/** Cambia la lista visible entre lista normal y Archivados; ignora repetidos. */
export function setChatPanelView(view: ChatPanelView): void {
  if (panelView === view) return;
  panelView = view;
  panelViewListeners.forEach((listener) => listener(view));
}

export function onChatPanelViewChange(listener: PanelViewListener): () => void {
  panelViewListeners.add(listener);
  return () => {
    panelViewListeners.delete(listener);
  };
}
