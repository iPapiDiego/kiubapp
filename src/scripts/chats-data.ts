import { isTauriRuntime } from '../lib/platform';
import { waChatsList } from '../lib/tauri/wa';
import type { Chat, ChatsListFilter, ChatsListResult } from '../types/wa';
import { CHATS_PAGE_LIMIT, chatSection, sortChats } from './chats-logic';
import { demoChannelsFor, demoChatsFor, demoCommunityChatsFor } from './demo-chats';

function demoPage(filter: ChatsListFilter, archived: boolean): ChatsListResult {
  let source: Chat[];
  if (filter === 'channels') source = demoChannelsFor();
  else if (filter === 'communities') source = demoCommunityChatsFor();
  else source = demoChatsFor(archived);
  const visible = source.filter((chat) =>
    filter === 'channels' || filter === 'communities'
      ? chat.archived === archived
      : filter === 'all' || filter === 'unread' || filter === 'favorites' || filter === 'groups',
  );
  let chats = visible;
  if (filter === 'channels' || filter === 'communities') {
    chats = visible.filter((chat) => chatSection(chat) === (filter === 'channels' ? 'channels' : 'communities'));
  } else if (!archived) {
    chats = visible.filter((chat) => chatSection(chat) === 'chats');
  }
  if (filter === 'unread') chats = chats.filter((chat) => chat.unread > 0);
  if (filter === 'favorites') chats = chats.filter((chat) => chat.favorite);
  if (filter === 'groups') chats = chats.filter((chat) => chat.kind === 'group');
  return { chats: sortChats(chats), next_cursor: null };
}

/** Página de una sección, con paginación del sidecar o datos demo. */
export async function fetchChatsPageFor(
  filter: ChatsListFilter,
  archived: boolean,
  cursor: string | null,
): Promise<ChatsListResult> {
  if (!isTauriRuntime()) {
    if (cursor) return { chats: [], next_cursor: null };
    return demoPage(filter, archived);
  }
  return waChatsList({
    filter,
    archived,
    query: '',
    limit: CHATS_PAGE_LIMIT,
    cursor,
  });
}

/** Página local de chats activos o archivados, ya ordenada según el contrato. */
export async function fetchChatsPage(
  archived: boolean,
  cursor: string | null,
): Promise<ChatsListResult> {
  return fetchChatsPageFor('all', archived, cursor);
}

/** Página de canales suscritos. */
export async function fetchChannelsPage(cursor: string | null): Promise<ChatsListResult> {
  return fetchChatsPageFor('channels', false, cursor);
}

/** Página de comunidades y sus grupos. */
export async function fetchCommunityChatsPage(cursor: string | null): Promise<ChatsListResult> {
  return fetchChatsPageFor('communities', false, cursor);
}
