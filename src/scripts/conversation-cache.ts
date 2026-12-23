import type { Message } from '../types/wa';
import { onSaverChange } from './background-saver';

export const CONVERSATION_CACHE_LIMIT = 20;

/** En ahorro solo conserva el chat abierto. */
export function trimWhileSaving(cache: ConversationCache, activeJid: () => string | undefined): () => void {
  return onSaverChange((saving) => {
    if (saving) cache.keepOnly(activeJid());
  });
}

export interface CachedConversation {
  messages: Message[];
  nextBefore: string | null;
}

/** Caché LRU en memoria con los últimos mensajes de hasta 20 chats abiertos. */
export class ConversationCache {
  private readonly entries = new Map<string, CachedConversation>();

  constructor(private readonly limit: number = CONVERSATION_CACHE_LIMIT) {}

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
    }
    this.entries.set(jid, value);
  }

  /** Suelta todos los chats guardados menos el indicado. */
  keepOnly(jid: string | undefined): void {
    for (const key of [...this.entries.keys()]) if (key !== jid) this.entries.delete(key);
  }

  delete(jid: string): void {
    this.entries.delete(jid);
  }

  clear(): void {
    this.entries.clear();
  }
}
