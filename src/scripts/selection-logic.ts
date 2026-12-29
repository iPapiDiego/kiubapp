import type { Message } from '../types/wa';
import { formatClock, sortMessages } from './conversation-logic';
import { copyTextFor } from './conversation-media';

export const MAX_SELECTED = 100;

/** Marca o desmarca juntos los mensajes de una fila; `full` si no caben. */
export function toggleSelection(
  current: ReadonlyMap<string, Message>,
  row: readonly Message[],
): { next: Map<string, Message>; full: boolean } {
  const next = new Map(current);
  const items = row.filter((message) =>
    message.kind !== 'deleted' && message.kind !== 'waiting' && message.kind !== 'system');
  if (items.length > 0 && items.every((message) => next.has(message.id))) {
    for (const message of items) next.delete(message.id);
    return { next, full: false };
  }
  const added = items.filter((message) => !next.has(message.id));
  if (next.size + added.length > MAX_SELECTED) return { next, full: true };
  for (const message of added) next.set(message.id, message);
  return { next, full: false };
}

/** Orden cronológico, sea cual sea el orden en que se marcaron. */
export const selectedInOrder = (selected: ReadonlyMap<string, Message>): Message[] =>
  sortMessages([...selected.values()]);

/** Texto de varios mensajes: uno solo va tal cual; varios, con hora y autor. */
export function selectionText(selected: ReadonlyMap<string, Message>): string {
  const items = selectedInOrder(selected).filter((message) => copyTextFor(message));
  if (items.length === 1 && items[0]) return copyTextFor(items[0]);
  return items
    .map((message) => `[${formatClock(message.timestamp)}] ${message.from_me ? 'Tú' : message.sender_name}: ${copyTextFor(message)}`)
    .join('\n');
}
