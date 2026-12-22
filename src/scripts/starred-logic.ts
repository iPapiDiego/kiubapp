import type { Message } from '../types/wa';
import { normalizeSearch } from './chats-logic';
import type { ChatMeta } from './media-logic';

export interface StarredFolder {
  senderJid: string | null;
  name: string;
  count: number;
  summary: string;
}

function sortNewest(messages: readonly Message[]): Message[] {
  return [...messages].sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
}

function searchText(message: Message, chats: Record<string, ChatMeta>): string {
  return [
    chats[message.chat_jid]?.name ?? '',
    message.sender_name,
    message.media?.file_name ?? '',
    message.text ?? '',
    message.caption ?? '',
  ].join(' ');
}

function countLabel(
  count: number,
  singular: string,
  plural: string,
  partial = false,
): string {
  const word = count === 1 ? singular : plural;
  return `${count}${partial ? '+' : ''} ${word}`;
}

export function isStarredMedia(message: Message): boolean {
  return message.kind === 'image' || message.kind === 'video' || message.kind === 'sticker';
}

export function starredSort(messages: readonly Message[]): Message[] {
  return sortNewest(messages);
}

export function mergeStarred(
  current: readonly Message[],
  incoming: readonly Message[],
): Message[] {
  const seen = new Set(current.map((message) => message.id));
  const merged = [...current];
  for (const message of incoming) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    merged.push(message);
  }
  return sortNewest(merged);
}

export function filterStarred(
  messages: readonly Message[],
  query: { senderJid: string | null; query: string },
  chats: Record<string, ChatMeta> = {},
): Message[] {
  const needle = normalizeSearch(query.query);
  return sortNewest(
    messages.filter(
      (message) =>
        (query.senderJid === null || message.sender_jid === query.senderJid) &&
        (!needle || normalizeSearch(searchText(message, chats)).includes(needle)),
    ),
  );
}

/** Filtros de la columna izquierda de Destacados, ordenados por frecuencia. */
export function buildStarredFilters(
  messages: readonly Message[],
  partial = false,
): StarredFolder[] {
  const total = messages.length;
  const groups = new Map<string, { name: string; count: number }>();
  for (const message of messages) {
    const key = message.sender_jid || message.sender_name;
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { name: message.sender_name || 'Desconocido', count: 1 });
  }
  const folders: StarredFolder[] = [
    {
      senderJid: null,
      name: 'Todos los destacados',
      count: total,
      summary: countLabel(total, 'mensaje guardado', 'mensajes guardados', partial),
    },
  ];
  const rest = [...groups.entries()]
    .map(([senderJid, group]) => ({
      senderJid,
      name: group.name,
      count: group.count,
      summary: countLabel(
        group.count,
        'mensaje destacado',
        'mensajes destacados',
        partial,
      ),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
  return [...folders, ...rest];
}

export function starredTarget(message: Message, chats: Record<string, ChatMeta> = {}): string {
  if (!message.from_me) return '→ Tú';
  return `→ ${chats[message.chat_jid]?.name ?? 'Chat'}`;
}
