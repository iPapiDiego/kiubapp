import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ChatClearedEvent, ChatPinnedEvent, Message, MessageDeletedEvent, MessageStatusEvent,
  PinnedMessage, PresenceEvent, ReactionEvent,
} from '../types/wa';
import type { DemoChange } from '../types/message-actions';
import { subscribeChatCleared } from './chat-cleared';
import type { ChatSelection } from './conversation-bus';
import { isSilentKind } from './conversation-silent';

export interface ConversationEventHandlers {
  activeChat: () => ChatSelection | null;
  upsertIncoming: (message: Message) => void;
  /** Cambio de un mensaje ya cargado (edición, destacado): no añade filas. */
  applyEdit: (message: Message) => void;
  applyStatus: (event: MessageStatusEvent) => void;
  /** `removed` es «para mí»: la fila desaparece en vez de quedar como eliminada. */
  removeMessage: (jid: string, id: string, removed?: boolean) => void;
  applyReaction: (messageId: string, reactions: ReactionEvent['reactions']) => void;
  applyPinned: (pinned: PinnedMessage | null) => void;
  applyPresence: (event: PresenceEvent) => void;
  /** Chat vaciado desde otro dispositivo: quita los mensajes hasta `before`. */
  applyChatCleared?: (event: ChatClearedEvent) => void;
}

/** En la demo las acciones de mensaje simulan aquí lo que anunciaría el sidecar. */
function demoEvents(handlers: ConversationEventHandlers): () => void {
  if (typeof window === 'undefined') return () => {};
  const onChange = (event: Event): void => {
    const change = (event as CustomEvent<DemoChange>).detail;
    if (change.type === 'edit') handlers.applyEdit(change.message);
    else if (change.type === 'pinned') handlers.applyPinned(change.pinned);
    else handlers.removeMessage(change.chat_jid, change.id, change.removed);
  };
  window.addEventListener('wa-demo-change', onChange);
  return () => window.removeEventListener('wa-demo-change', onChange);
}

/** Registra los eventos wa:// de la conversación activa (solo Tauri). */
export function startConversationEvents(
  native: boolean,
  handlers: ConversationEventHandlers,
): () => void {
  if (!native) return demoEvents(handlers);
  let disposed = false;
  const listeners: UnlistenFn[] = [];
  const addListener = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  const stopCleared = subscribeChatCleared(
    (handler) => listen<ChatClearedEvent>('wa://chat-cleared', ({ payload }) => handler(payload)),
    (event) => {
      const active = handlers.activeChat();
      if (!active || event.chat_jid !== active.jid) return;
      handlers.applyChatCleared?.(event);
    },
  );
  void Promise.all([
    listen<{ message?: Message; live?: boolean }>('wa://message-upsert', ({ payload }) => {
      const active = handlers.activeChat();
      const message = payload?.message;
      if (!active || !message || message.chat_jid !== active.jid) return;
      // Lo histórico no es un mensaje nuevo: las filas waiting/system sí se insertan sin avisar.
      if (payload?.live === false && !isSilentKind(message)) handlers.applyEdit(message);
      else handlers.upsertIncoming(message);
    }),
    listen<MessageStatusEvent>('wa://message-status', ({ payload }) => {
      const active = handlers.activeChat();
      if (!active || !payload || payload.chat_jid !== active.jid) return;
      if (!Array.isArray(payload.ids)) return;
      handlers.applyStatus(payload);
    }),
    listen<MessageDeletedEvent>('wa://message-deleted', ({ payload }) => {
      if (!payload || typeof payload.chat_jid !== 'string' || typeof payload.id !== 'string') return;
      handlers.removeMessage(payload.chat_jid, payload.id, payload.removed === true);
    }),
    listen<ReactionEvent>('wa://reaction', ({ payload }) => {
      const active = handlers.activeChat();
      if (!active || !payload || payload.chat_jid !== active.jid) return;
      if (typeof payload.message_id !== 'string' || !Array.isArray(payload.reactions)) return;
      handlers.applyReaction(payload.message_id, payload.reactions);
    }),
    listen<PresenceEvent>('wa://presence', ({ payload }) => {
      const active = handlers.activeChat();
      if (!active || !payload || payload.jid !== active.jid) return;
      handlers.applyPresence(payload);
    }),
    listen<ChatPinnedEvent>('wa://chat-pinned', ({ payload }) => {
      const active = handlers.activeChat();
      if (!active || !payload || payload.chat_jid !== active.jid) return;
      const next = payload.pinned;
      if (next !== null && (typeof next?.id !== 'string' || typeof next?.preview !== 'string')) return;
      handlers.applyPinned(next ?? null);
    }),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => {});
  return () => {
    disposed = true;
    stopCleared();
    listeners.forEach((unlisten) => unlisten());
  };
}
