import { isTauriRuntime } from '../lib/platform';
import { waChatsList } from '../lib/tauri/wa';
import type { Chat } from '../types/wa';
import { CHATS_PAGE_LIMIT, sortChats } from './chats-logic';

const MAX_PAGES = 50;
const demoCache = new Map<boolean, Promise<Chat[]>>();

function readFixture(raw: unknown): Chat[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Chat[]) : [];
  } catch {
    return [];
  }
}

/** Fuera de Tauri se usan los fixtures locales; nunca se pide al sidecar. */
function loadDemoChats(archived: boolean): Promise<Chat[]> {
  const cached = demoCache.get(archived);
  if (cached) return cached;
  const request = import('../../tests/fixtures/chats.json?raw')
    .then((mod) => readFixture((mod as { default?: unknown }).default ?? mod))
    .then((chats) => sortChats(chats.filter((chat) => chat.archived === archived)))
    .catch(() => []);
  demoCache.set(archived, request);
  return request;
}

/** Recorre las páginas del sidecar hasta agotar `next_cursor` (tope de seguridad). */
async function loadAllFromSidecar(archived: boolean): Promise<Chat[]> {
  const chats: Chat[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await waChatsList({
      filter: 'all',
      archived,
      query: '',
      limit: CHATS_PAGE_LIMIT,
      cursor,
    });
    for (const chat of result.chats) {
      if (seen.has(chat.jid)) continue;
      seen.add(chat.jid);
      chats.push(chat);
    }
    if (!result.next_cursor || result.next_cursor === cursor) break;
    cursor = result.next_cursor;
  }
  return sortChats(chats);
}

/** Lista completa de activos o archivados, ya ordenada según el contrato. */
export function fetchAllChats(archived: boolean): Promise<Chat[]> {
  if (!isTauriRuntime()) return loadDemoChats(archived);
  return loadAllFromSidecar(archived);
}
