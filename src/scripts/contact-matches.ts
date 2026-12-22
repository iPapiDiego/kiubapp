import type { Chat } from '../types/wa';
import { normalizeSearch } from './chats-logic';

const MAX_CONTACTS = 50;

/** Contactos sin conversación que coinciden con la búsqueda, sin repetidos. */
export function matchContacts(results: readonly Chat[], query: string): Chat[] {
  if (!query.trim()) return [];
  const needle = normalizeSearch(query);
  const seen = new Set<string>();
  const out: Chat[] = [];
  for (const chat of results) {
    if (!chat.contact_only || seen.has(chat.jid)) continue;
    if (!normalizeSearch(chat.name).includes(needle)) continue;
    seen.add(chat.jid);
    out.push(chat);
    if (out.length >= MAX_CONTACTS) break;
  }
  return out;
}
