import { createSubscriber } from 'svelte/reactivity';
import type { WaCall } from '../types/wa';
import { currentConversation } from './conversation-bus';

// Puente entre el panel de conversación y las filas: las llamadas no son mensajes,
// así que no pasan por el controlador, la caché ni la paginación.
let visible: { jid: string | null; calls: readonly WaCall[] } = { jid: null, calls: [] };
const listeners = new Set<() => void>();
const subscribe = createSubscriber((update) => {
  listeners.add(update);
  return () => {
    listeners.delete(update);
  };
});

/** Publica las llamadas que se pintan en la conversación abierta. */
export function showChatCalls(jid: string | null, calls: readonly WaCall[]): void {
  if (visible.jid === jid && calls.length === 0 && visible.calls.length === 0) return;
  visible = { jid, calls };
  listeners.forEach((update) => update());
}

/** Llamadas del chat abierto; vacío si lo publicado es de otro. Reactiva en Svelte. */
export function visibleChatCalls(): readonly WaCall[] {
  subscribe();
  return visible.jid === currentConversation()?.jid ? visible.calls : [];
}
