import type { ChatClearedEvent, Message } from '../types/wa';

/** Valida el aviso `chat_cleared` antes de tocar la memoria de la interfaz. */
export function isChatClearedEvent(value: unknown): value is ChatClearedEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<ChatClearedEvent>;
  return typeof event.chat_jid === 'string' && event.chat_jid.length > 0
    && typeof event.before === 'number' && Number.isInteger(event.before) && event.before > 0;
}

/** Un mensaje se quita de memoria si es del chat, no está destacado y es hasta `before`. */
export function isClearedByChatEvent(
  message: Pick<Message, 'chat_jid' | 'timestamp' | 'starred'>,
  event: ChatClearedEvent,
): boolean {
  return message.chat_jid === event.chat_jid
    && !message.starred
    && message.timestamp <= event.before;
}

/** Copia la lista sin los mensajes que borra de memoria el vaciado de un chat. */
export function withoutClearedMessages(
  messages: readonly Message[],
  event: ChatClearedEvent,
): Message[] {
  return messages.filter((message) => !isClearedByChatEvent(message, event));
}

/**
 * Suscribe al aviso con limpieza segura: si la escucha se monta tarde, se suelta
 * en el acto; tras `stop` ningún evento vuelve a llegar al manejador.
 */
export function subscribeChatCleared(
  listen: (handler: (event: ChatClearedEvent) => void) => Promise<() => void>,
  handler: (event: ChatClearedEvent) => void,
): () => void {
  let stopped = false;
  let unlisten: (() => void) | null = null;
  let pending: Promise<() => void>;
  try {
    pending = listen((event) => {
      if (!stopped && isChatClearedEvent(event)) handler(event);
    });
  } catch {
    return () => {};
  }
  void pending.then((fn) => {
    if (stopped) fn();
    else unlisten = fn;
  }).catch(() => {});
  return () => {
    stopped = true;
    unlisten?.();
    unlisten = null;
  };
}
