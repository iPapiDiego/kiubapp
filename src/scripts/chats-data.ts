import { isTauriRuntime } from '../lib/platform';
import { waChatsList } from '../lib/tauri/wa';
import type { Chat, ChatsListResult } from '../types/wa';
import { CHATS_PAGE_LIMIT, sortChats } from './chats-logic';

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

/** Página local de chats activos o archivados, ya ordenada según el contrato. */
export async function fetchChatsPage(
  archived: boolean,
  cursor: string | null,
): Promise<ChatsListResult> {
  if (!isTauriRuntime()) {
    if (cursor) return { chats: [], next_cursor: null };
    const chats = await loadDemoChats(archived);
    return { chats, next_cursor: null };
  }
  return waChatsList({
    filter: 'all',
    archived,
    query: '',
    limit: CHATS_PAGE_LIMIT,
    cursor,
  });
}
