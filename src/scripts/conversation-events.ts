import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ChatPinnedEvent, Message, MessageDeletedEvent, MessageStatusEvent, PinnedMessage,
  PresenceEvent, ReactionEvent,
} from '../types/wa';
import type { ChatSelection } from './conversation-bus';

export interface ConversationEventHandlers {
  activeChat: () => ChatSelection | null;
  upsertIncoming: (message: Message) => void;
  /** Cambio de un mensaje ya cargado (edición, destacado): no añade filas. */
  applyEdit: (message: Message) => void;
  applyStatus: (event: MessageStatusEvent) => void;
  removeMessage: (jid: string, id: string) => void;
  applyReaction: (messageId: string, reactions: ReactionEvent['reactions']) => void;
  applyPinned: (pinned: PinnedMessage | null) => void;
  applyPresence: (event: PresenceEvent) => void;
}

/** Registra los eventos wa:// de la conversación activa (solo Tauri). */
export function startConversationEvents(
  native: boolean,
  handlers: ConversationEventHandlers,
): () => void {
  if (!native) return () => {};
  let disposed = false;
  const listeners: UnlistenFn[] = [];
  const addListener = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  void Promise.all([
    listen<{ message?: Message; live?: boolean }>('wa://message-upsert', ({ payload }) => {
      const active = handlers.activeChat();
      const message = payload?.message;
      if (!active || !message || message.chat_jid !== active.jid) return;
      // Lo histórico no es un mensaje nuevo: solo actualiza filas ya cargadas.
      if (payload?.live === false) handlers.applyEdit(message);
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
      handlers.removeMessage(payload.chat_jid, payload.id);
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
    listeners.forEach((unlisten) => unlisten());
  };
}
