import { isTauriRuntime } from '../lib/platform';
import { waChatsList } from '../lib/tauri/wa';
import type { Chat, ChatsListParams, ChatsListResult } from '../types/wa';
import { CHATS_PAGE_LIMIT } from './chats-logic';

export type ContactsPageFetcher = (params: ChatsListParams) => Promise<ChatsListResult>;

/** Máximo de páginas que se recorren por consulta de contactos. */
const MAX_CONTACT_PAGES = 4;

/**
 * Busca personas sin conversación en el historial local. No guarda estado ni
 * toca las listas: cada llamada devuelve sus propios resultados.
 */
export async function findContacts(
  text: string,
  native: boolean = isTauriRuntime(),
  fetchPage: ContactsPageFetcher = waChatsList,
  isContact: (chat: Chat) => boolean = (chat) => chat.contact_only === true,
): Promise<Chat[]> {
  const needle = text.trim();
  if (!native || !needle) return [];
  const found: Chat[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  try {
    for (let page = 0; page < MAX_CONTACT_PAGES; page += 1) {
      const result = await fetchPage({
        filter: 'all',
        archived: false,
        query: needle.slice(0, 100),
        limit: CHATS_PAGE_LIMIT,
        cursor,
      });
      for (const chat of result.chats) {
        if (!isContact(chat) || seen.has(chat.jid)) continue;
        seen.add(chat.jid);
        found.push(chat);
      }
      if (!result.next_cursor || result.next_cursor === cursor) break;
      cursor = result.next_cursor;
    }
  } catch {
    return [];
  }
  return found;
}
