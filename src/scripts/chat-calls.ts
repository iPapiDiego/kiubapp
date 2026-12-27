import { createSubscriber } from 'svelte/reactivity';
import type { WaCall } from '../types/wa';
import { currentConversation, panelSelection } from './conversation-bus';

// Puente entre el panel de conversación y las filas: las llamadas no son mensajes,
// así que no pasan por el controlador, la caché ni la paginación.
const visible = new Map<string, readonly WaCall[]>();
const MAX_TRACKED_CHATS = 8;
const listeners = new Set<() => void>();
const notify = (): void => { listeners.forEach((update) => update()); };
const subscribe = createSubscriber((update) => {
  listeners.add(update);
  return () => {
    listeners.delete(update);
  };
});
let listening = false;

function ensureLockListener(): void {
  if (listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  listening = true;
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) clearChatCalls();
  });
  window.addEventListener('wa-state-change', (event) => {
    const state = (event as CustomEvent<{ state?: string }>).detail?.state;
    if (state === 'logged_out' || state === 'unpaired') clearChatCalls();
  });
}

function protectedJids(): Set<string> {
  const keep = new Set<string>();
  for (const side of ['left', 'right'] as const) {
    const selection = panelSelection(side);
    if (selection) keep.add(selection.jid);
  }
  const current = currentConversation();
  if (current) keep.add(current.jid);
  return keep;
}

/** Vacía todas las llamadas en memoria al bloquear o cambiar de cuenta. */
export function clearChatCalls(): void {
  if (visible.size === 0) return;
  visible.clear();
  notify();
}

/** Publica las llamadas que se pintan en la conversación de un panel. */
export function showChatCalls(jid: string | null, calls: readonly WaCall[]): void {
  if (!jid) return;
  ensureLockListener();
  const previous = visible.get(jid);
  if (calls.length === 0) {
    if (!previous || previous.length === 0) return;
    visible.delete(jid);
    notify();
    return;
  }
  if (previous === calls) return;
  if (!visible.has(jid) && visible.size >= MAX_TRACKED_CHATS) {
    const keep = protectedJids();
    let oldest: string | undefined;
    for (const key of visible.keys()) {
      if (!keep.has(key)) { oldest = key; break; }
    }
    if (oldest !== undefined) visible.delete(oldest);
  }
  visible.set(jid, calls);
  notify();
}

/** Llamadas del chat indicado; sin jid, las del chat abierto. Reactiva en Svelte. */
export function visibleChatCalls(jid: string | null = currentConversation()?.jid ?? null): readonly WaCall[] {
  subscribe();
  ensureLockListener();
  if (!jid) return [];
  return visible.get(jid) ?? [];
}
