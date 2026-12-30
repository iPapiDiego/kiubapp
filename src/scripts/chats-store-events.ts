import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Chat, PresenceEvent, SyncProgressEvent } from '../types/wa';

export interface ChatStoreEventHandlers {
  blocked: () => boolean;
  applyUpsert: (chat: Chat) => void;
  removeJid: (jid: string, mergedInto?: string) => void;
  updatePresence: (event: PresenceEvent) => void;
  updateSync: (payload: SyncProgressEvent) => void;
}

/** Escuchas nativas de la tienda de chats; al limpiar suelta también las pendientes. */
export function attachChatStoreEvents(native: boolean, handlers: ChatStoreEventHandlers): () => void {
  if (!native) return () => {};
  let disposed = false;
  const listeners: UnlistenFn[] = [];
  const addListener = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  void Promise.all([
    listen<{ chat?: Chat }>('wa://chat-upsert', ({ payload }) => {
      if (handlers.blocked() || !payload?.chat || typeof payload.chat.jid !== 'string') return;
      handlers.applyUpsert(payload.chat);
    }),
    listen<{ jid?: string; merged_into?: string }>('wa://chat-remove', ({ payload }) => {
      if (handlers.blocked() || typeof payload?.jid !== 'string') return;
      handlers.removeJid(payload.jid, typeof payload.merged_into === 'string' ? payload.merged_into : undefined);
    }),
    listen<PresenceEvent>('wa://presence', ({ payload }) => {
      if (handlers.blocked() || !payload || typeof payload.jid !== 'string') return;
      handlers.updatePresence(payload);
    }),
    listen<SyncProgressEvent>('wa://sync-progress', ({ payload }) => {
      if (handlers.blocked() || !payload) return;
      handlers.updateSync(payload);
    }),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => {});
  return () => {
    disposed = true;
    listeners.forEach((unlisten) => unlisten());
  };
}
