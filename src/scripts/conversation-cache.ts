import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  ChatClearedEvent, Message, MessageDeletedEvent, MessageStatusEvent, ReactionEvent,
} from '../types/wa';
import { applyDeletion } from './action-rules';
import { onSaverChange } from './background-saver';
import {
  isChatClearedEvent, subscribeChatCleared, withoutClearedMessages,
} from './chat-cleared';
import {
  applyReactionEvent, applyStatusEvent, sortMessages, upsertMessage,
} from './conversation-logic';
import { insertSilentMessage, isSilentKind } from './conversation-silent';

export const CONVERSATION_CACHE_LIMIT = 20;

/** En ahorro solo conserva los chats abiertos (uno o varios paneles). */
export function trimWhileSaving(
  cache: ConversationCache,
  activeJids: () => string | undefined | readonly (string | null | undefined)[],
  subscribe: (listener: (saving: boolean) => void) => () => void = onSaverChange,
): () => void {
  return subscribe((saving) => {
    if (!saving) return;
    const value = activeJids();
    const keep = Array.isArray(value) ? value : [value];
    cache.keepOnlyMany(keep.filter((jid): jid is string => typeof jid === 'string' && jid.length > 0));
  });
}

export interface CachedConversation {
  messages: Message[];
  nextBefore: string | null;
}

/** Caché LRU en memoria con los últimos mensajes de hasta 20 chats abiertos. */
export class ConversationCache {
  private readonly entries = new Map<string, CachedConversation>();
  private readonly removed = new Map<string, Set<string>>();
  private readonly cleared = new Map<string, number>();

  constructor(private readonly limit: number = CONVERSATION_CACHE_LIMIT) {}

  /** Recuerda un id eliminado para no reinsertarlo por un upsert silencioso tardío. */
  markRemoved(jid: string, id: string): void {
    if (!jid || !id) return;
    let ids = this.removed.get(jid);
    if (!ids) { ids = new Set(); this.removed.set(jid, ids); }
    ids.add(id);
  }

  isRemoved(jid: string, id: string): boolean {
    return this.removed.get(jid)?.has(id) === true;
  }

  /** Recuerda la hora de vaciado para no reinsertar filas vaciadas. */
  markCleared(jid: string, before: number): void {
    if (!jid || !(before > 0)) return;
    if (before > (this.cleared.get(jid) ?? 0)) this.cleared.set(jid, before);
  }

  clearedBefore(jid: string): number {
    return this.cleared.get(jid) ?? 0;
  }

  get size(): number {
    return this.entries.size;
  }

  get(jid: string): CachedConversation | null {
    const entry = this.entries.get(jid);
    if (!entry) return null;
    this.entries.delete(jid);
    this.entries.set(jid, entry);
    return entry;
  }

  set(jid: string, value: CachedConversation): void {
    if (this.limit <= 0) return;
    if (this.entries.has(jid)) this.entries.delete(jid);
    while (this.entries.size >= this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
      this.removed.delete(oldest);
      this.cleared.delete(oldest);
    }
    this.entries.set(jid, value);
  }

  /**
   * Aplica un cambio a la copia guardada de un chat sin alterar su puesto LRU.
   * Si la entrada no existe no hace nada; si el resultado no es seguro, la descarta.
   */
  update(jid: string, change: (messages: readonly Message[]) => readonly Message[]): boolean {
    const entry = this.entries.get(jid);
    if (!entry) return false;
    try {
      const result = change(entry.messages);
      if (!Array.isArray(result) || result.some((message) =>
        !message || typeof message.id !== 'string' || message.chat_jid !== jid)) {
        this.entries.delete(jid);
        return false;
      }
      this.entries.set(jid, { ...entry, messages: [...result] });
      return true;
    } catch {
      this.entries.delete(jid);
      return false;
    }
  }

  /** Suelta todos los chats guardados menos el indicado. */
  keepOnly(jid: string | undefined): void {
    this.keepOnlyMany(jid ? [jid] : []);
  }

  /** Suelta todos los chats guardados menos los indicados (los paneles abiertos). */
  keepOnlyMany(jids: readonly string[]): void {
    const keep = new Set(jids);
    for (const key of [...this.entries.keys()]) if (!keep.has(key)) this.entries.delete(key);
    for (const key of [...this.removed.keys()]) if (!keep.has(key)) this.removed.delete(key);
    for (const key of [...this.cleared.keys()]) if (!keep.has(key)) this.cleared.delete(key);
  }

  delete(jid: string): void {
    this.entries.delete(jid);
    this.removed.delete(jid);
    this.cleared.delete(jid);
  }

  clear(): void {
    this.entries.clear();
    this.removed.clear();
    this.cleared.clear();
  }
}

const STATUSES = new Set(['pending', 'sent', 'delivered', 'read', 'failed']);

function validMessage(message: unknown): message is Message {
  const value = message as Partial<Message> | null | undefined;
  return !!value && typeof value.id === 'string' && value.id.length > 0
    && typeof value.chat_jid === 'string' && value.chat_jid.length > 0
    && typeof value.timestamp === 'number' && Number.isFinite(value.timestamp)
    && typeof value.kind === 'string' && Array.isArray(value.reactions);
}

function discardFor(cache: ConversationCache, value: unknown): void {
  const jid = (value as { chat_jid?: unknown } | null | undefined)?.chat_jid;
  if (typeof jid === 'string' && jid.length > 0) cache.delete(jid);
}

/** Edición histórica: solo toca filas existentes; waiting/system se insertan sin avisar. */
export function applyCachedEdit(cache: ConversationCache, message: Message): void {
  if (!validMessage(message)) {
    discardFor(cache, message);
    return;
  }
  if (isSilentKind(message)) {
    cache.update(message.chat_jid, (messages) => insertSilentMessage(messages, message, {
      clearedBefore: cache.clearedBefore(message.chat_jid),
      isRemoved: (id) => cache.isRemoved(message.chat_jid, id),
    }));
    return;
  }
  cache.update(message.chat_jid, (messages) =>
    messages.some((item) => item.id === message.id) ? upsertMessage(messages, message) : messages);
}

/** Mensaje nuevo en vivo, con el mismo merge que la conversación abierta si se aporta. */
export function applyCachedIncoming(
  cache: ConversationCache,
  message: Message,
  merge?: (messages: readonly Message[]) => readonly Message[],
): void {
  if (!validMessage(message)) {
    discardFor(cache, message);
    return;
  }
  cache.update(message.chat_jid, (messages) => {
    const next = upsertMessage(messages, message);
    return merge ? merge(next) : next;
  });
}

/** Estado de envío (pendiente, entregado, leído…) sobre la copia. */
export function applyCachedStatus(cache: ConversationCache, event: MessageStatusEvent): void {
  if (!event || typeof event.chat_jid !== 'string' || event.chat_jid.length === 0) return;
  if (!Array.isArray(event.ids) || !STATUSES.has(event.status)) {
    cache.delete(event.chat_jid);
    return;
  }
  cache.update(event.chat_jid, (messages) => applyStatusEvent(messages, event));
}

/** Reacciones completas de un mensaje sobre la copia. */
export function applyCachedReaction(cache: ConversationCache, event: ReactionEvent): void {
  if (!event || typeof event.chat_jid !== 'string' || event.chat_jid.length === 0) return;
  const valid = typeof event.message_id === 'string' && event.message_id.length > 0
    && Array.isArray(event.reactions) && event.reactions.every((reaction) =>
      !!reaction && typeof reaction.emoji === 'string'
      && typeof reaction.count === 'number' && typeof reaction.from_me === 'boolean');
  if (!valid) {
    cache.delete(event.chat_jid);
    return;
  }
  cache.update(event.chat_jid, (messages) =>
    applyReactionEvent(messages, event.message_id, event.reactions));
}

/** Borrado: «para todos» deja la fila eliminada sin contenido; «para mí» la quita. */
export function applyCachedDeletion(
  cache: ConversationCache,
  jid: string,
  id: string,
  removed: boolean | undefined,
): void {
  if (typeof jid !== 'string' || jid.length === 0) return;
  if (typeof id !== 'string' || id.length === 0) {
    cache.delete(jid);
    return;
  }
  cache.markRemoved(jid, id);
  cache.update(jid, (messages) => applyDeletion(messages, id, removed));
}

/** Chat vaciado: la copia guardada pierde los no destacados hasta `before`. */
export function applyCachedChatCleared(cache: ConversationCache, event: ChatClearedEvent): void {
  if (!isChatClearedEvent(event)) return;
  cache.markCleared(event.chat_jid, event.before);
  cache.update(event.chat_jid, (messages) => withoutClearedMessages(messages, event));
}

/**
 * Escucha global de conversación para mantener al día las copias de chats
 * cerrados. Aplica los mismos eventos que la conversación abierta; los de esa
 * conversación siguen pasando por `startConversationEvents`.
 */
export function startConversationCacheEvents(
  native: boolean,
  cache: ConversationCache,
  merge: (jid: string, messages: readonly Message[]) => readonly Message[] =
    (_jid, messages) => messages,
): () => void {
  if (!native || typeof window === 'undefined') return () => {};
  let disposed = false;
  const listeners: UnlistenFn[] = [];
  const add = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  const stopCleared = subscribeChatCleared(
    (handler) => listen<ChatClearedEvent>('wa://chat-cleared', ({ payload }) => handler(payload)),
    (event) => {
      applyCachedChatCleared(cache, event);
    },
  );
  void Promise.all([
    listen<{ message?: Message; live?: boolean }>('wa://message-upsert', ({ payload }) => {
      const message = payload?.message;
      if (!message || typeof message !== 'object') return;
      if (payload?.live === false) applyCachedEdit(cache, message);
      else applyCachedIncoming(cache, message, (list) => merge(message.chat_jid, list));
    }),
    listen<MessageStatusEvent>('wa://message-status', ({ payload }) => {
      if (payload && typeof payload === 'object') applyCachedStatus(cache, payload);
    }),
    listen<MessageDeletedEvent>('wa://message-deleted', ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      applyCachedDeletion(cache, payload.chat_jid, payload.id, payload.removed === true);
    }),
    listen<ReactionEvent>('wa://reaction', ({ payload }) => {
      if (payload && typeof payload === 'object') applyCachedReaction(cache, payload);
    }),
  ])
    .then((fns) => fns.forEach(add))
    .catch(() => {});
  return () => {
    disposed = true;
    stopCleared();
    listeners.forEach((unlisten) => unlisten());
  };
}

function before(a: Message, b: Message): boolean {
  return a.timestamp < b.timestamp || (a.timestamp === b.timestamp && a.id.localeCompare(b.id) < 0);
}

/**
 * Al recargar la primera página, conserva las páginas antiguas ya cargadas solo si
 * la página nueva incluye el mensaje más antiguo de la copia (solape demostrable):
 * así no quedan huecos ni duplicados. Si no hay solape, devuelve la página nueva.
 */
export function mergeReloadedMessages(
  previous: readonly Message[],
  fresh: readonly Message[],
  previousNext: string | null,
  freshNext: string | null,
): { messages: Message[]; nextBefore: string | null } {
  if (fresh.length === 0) return { messages: [], nextBefore: freshNext };
  const sortedFresh = sortMessages(fresh);
  const freshOldest = sortedFresh[0]!;
  const overlaps = previous.some((message) => message.id === freshOldest.id);
  if (!overlaps) return { messages: sortedFresh, nextBefore: freshNext };
  const freshIds = new Set(sortedFresh.map((message) => message.id));
  const prefix = previous.filter((message) => !freshIds.has(message.id) && before(message, freshOldest));
  if (prefix.length === 0) return { messages: sortedFresh, nextBefore: freshNext };
  const byId = new Map<string, Message>();
  for (const message of prefix) byId.set(message.id, message);
  for (const message of sortedFresh) byId.set(message.id, message);
  return {
    messages: [...byId.values()].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id)),
    nextBefore: previousNext,
  };
}
