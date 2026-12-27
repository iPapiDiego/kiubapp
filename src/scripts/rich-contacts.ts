import { isTauriRuntime } from '../lib/platform';
import { waChatsList } from '../lib/tauri/wa';
import type { Chat, ChatsListParams, ChatsListResult } from '../types/wa';
import { CHATS_PAGE_LIMIT } from './chats-logic';

export const MAX_SHARED_CONTACTS = 10;

export interface ContactCandidate {
  jid: string;
  name: string;
}

/** Solo personas (número o LID); nunca grupos, canales ni difusiones. */
export function isPersonJid(jid: string): boolean {
  return /^\d+@(s\.whatsapp\.net|lid)$/.test(jid);
}

/** Convierte resultados de chats en candidatos únicos y con nombre. */
export function contactCandidates(chats: readonly Chat[]): ContactCandidate[] {
  const seen = new Set<string>();
  const out: ContactCandidate[] = [];
  for (const chat of chats) {
    if (!isPersonJid(chat.jid) || seen.has(chat.jid)) continue;
    const name = (chat.name ?? '').trim();
    if (!name) continue;
    seen.add(chat.jid);
    out.push({ jid: chat.jid, name });
  }
  return out;
}

/** Marca o desmarca una persona sin pasar de 10; devuelve también si topó con el máximo. */
export function toggleContact(
  selected: readonly string[],
  jid: string,
  max = MAX_SHARED_CONTACTS,
): { selected: string[]; limited: boolean } {
  if (selected.includes(jid)) {
    return { selected: selected.filter((item) => item !== jid), limited: false };
  }
  if (selected.length >= max) return { selected: [...selected], limited: true };
  return { selected: [...selected, jid], limited: false };
}

/** Busca contactos y chats de personas con la misma API paginada de la lista. */
export async function findContactCandidates(
  query: string,
  options: {
    native?: boolean;
    fetchPage?: (params: ChatsListParams) => Promise<ChatsListResult>;
  } = {},
): Promise<ContactCandidate[]> {
  const native = options.native ?? isTauriRuntime();
  if (!native) return [];
  const fetchPage = options.fetchPage ?? waChatsList;
  const needle = query.trim().slice(0, 100);
  try {
    const page = await fetchPage({
      filter: 'all',
      archived: false,
      query: needle,
      limit: CHATS_PAGE_LIMIT,
      cursor: null,
    });
    return contactCandidates(page.chats);
  } catch {
    return [];
  }
}
