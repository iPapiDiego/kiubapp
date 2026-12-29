import type { Message } from '../types/wa';
import { sortMessages, upsertMessage } from './conversation-logic';

/** Filas que llegan con live=false pero deben insertarse en su sitio sin avisar. */
export function isSilentKind(message: Pick<Message, 'kind'>): boolean {
  return message.kind === 'waiting' || message.kind === 'system';
}

function before(a: Message, b: Message): boolean {
  return a.timestamp < b.timestamp
    || (a.timestamp === b.timestamp && a.id.localeCompare(b.id) < 0);
}

export interface SilentInsertOptions {
  clearedBefore?: number;
  isRemoved?: (id: string) => boolean;
}

/**
 * Inserta una fila waiting/system sin dejar huecos: nunca antes de la primera
 * fila cargada, ni si ya se eliminó o vació. Si ya existe la actualiza en su sitio.
 */
export function insertSilentMessage(
  messages: readonly Message[],
  message: Message,
  options: SilentInsertOptions = {},
): Message[] {
  const existing = messages.find((item) => item.id === message.id);
  if (existing) {
    if (existing.kind === 'deleted') return [...messages];
    return upsertMessage(messages, message);
  }
  if (options.isRemoved?.(message.id)) return [...messages];
  const cleared = options.clearedBefore ?? 0;
  if (cleared > 0 && message.timestamp <= cleared) return [...messages];
  if (messages.length > 0) {
    let oldest = messages[0]!;
    for (const item of messages) if (before(item, oldest)) oldest = item;
    if (before(message, oldest)) return [...messages];
  }
  return sortMessages([...messages, message]);
}

export interface SilentHost {
  readonly historical: boolean;
  readonly cache: {
    clearedBefore(jid: string): number;
    isRemoved(jid: string, id: string): boolean;
  };
  apply(change: (list: Message[]) => Message[]): void;
}

/** Aplica un upsert silencioso al chat abierto sin pasar por el flujo de mensaje nuevo. */
export function applySilentIncoming(host: SilentHost, message: Message): void {
  if (host.historical) return;
  host.apply((list) => insertSilentMessage(list, message, {
    clearedBefore: host.cache.clearedBefore(message.chat_jid),
    isRemoved: (id) => host.cache.isRemoved(message.chat_jid, id),
  }));
}
