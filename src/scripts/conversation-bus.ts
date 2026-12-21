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

let current: ChatSelection | null = null;
const listeners = new Set<Listener>();
const unarchiveListeners = new Set<UnarchiveListener>();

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
