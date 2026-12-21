import type { Chat } from '../types/wa';

export interface ChatSelection {
  jid: string;
  name: string;
  kind: Chat['kind'];
}

type Listener = (value: ChatSelection | null) => void;

let current: ChatSelection | null = null;
const listeners = new Set<Listener>();

function same(a: ChatSelection | null, b: ChatSelection | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.jid === b.jid && a.name === b.name && a.kind === b.kind;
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
