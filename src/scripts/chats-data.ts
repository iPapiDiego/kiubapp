import { isTauriRuntime } from '../lib/platform';
import { waChatsList } from '../lib/tauri/wa';
import type { ChatsListResult } from '../types/wa';
import { CHATS_PAGE_LIMIT, sortChats } from './chats-logic';
import { demoChatsFor } from './demo-chats';

/** Página local de chats activos o archivados, ya ordenada según el contrato. */
export async function fetchChatsPage(
  archived: boolean,
  cursor: string | null,
): Promise<ChatsListResult> {
  if (!isTauriRuntime()) {
    if (cursor) return { chats: [], next_cursor: null };
    return { chats: sortChats(demoChatsFor(archived)), next_cursor: null };
  }
  return waChatsList({
    filter: 'all',
    archived,
    query: '',
    limit: CHATS_PAGE_LIMIT,
    cursor,
  });
}
