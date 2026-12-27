import type { Message } from '../types/wa';
import { onSaverChange } from './background-saver';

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
    this.keepOnlyMany(jid ? [jid] : []);
  }

  /** Suelta todos los chats guardados menos los indicados (los paneles abiertos). */
  keepOnlyMany(jids: readonly string[]): void {
    const keep = new Set(jids);
    for (const key of [...this.entries.keys()]) if (!keep.has(key)) this.entries.delete(key);
  }

  delete(jid: string): void {
    this.entries.delete(jid);
  }

  clear(): void {
    this.entries.clear();
  }
}
