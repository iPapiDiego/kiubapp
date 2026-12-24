import type { Message } from '../types/wa';
import { toggleSelection } from './selection-logic';

/** Selección múltiple del chat abierto. Vive fuera de la lista virtual. */
let chat = $state<string | null>(null);
let selected = $state.raw<ReadonlyMap<string, Message>>(new Map());
let full = $state(false);

export const messageSelection = {
  get chat() { return chat; },
  get items() { return selected; },
  get count() { return selected.size; },
  get full() { return full; },
  active: (jid: string): boolean => chat === jid,
  has: (id: string): boolean => selected.has(id),
  start(jid: string, row: readonly Message[] = []): void {
    chat = jid;
    ({ next: selected, full } = toggleSelection(new Map(), row));
  },
  toggle(row: readonly Message[]): void {
    ({ next: selected, full } = toggleSelection(selected, row));
  },
  /** Saca lo que se haya eliminado mientras estaba marcado. */
  prune(messages: readonly Message[]): void {
    const gone = messages.filter((message) => message.kind === 'deleted' && selected.has(message.id));
    if (gone.length === 0) return;
    const next = new Map(selected);
    for (const message of gone) next.delete(message.id);
    selected = next;
  },
  clear(): void {
    chat = null;
    selected = new Map();
    full = false;
  },
};

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) messageSelection.clear();
  });
}
