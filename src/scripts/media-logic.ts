import type { Chat, Message } from '../types/wa';
import { normalizeSearch } from './chats-logic';
import {
  countLabel,
  formatGroupMeta,
  mediaBreakdown,
  messageCategory,
  type MediaFilter,
} from './media-format';

export type { MediaFilter } from './media-format';


export interface ChatMeta {
  name: string;
  kind: Chat['kind'];
}

const CHAT_KINDS: readonly Chat['kind'][] = ['direct', 'group', 'channel', 'broadcast'];

/** Conserva el tipo real del chat; valores desconocidos se tratan como directos. */
export function normalizeChatKind(value: unknown): Chat['kind'] {
  return CHAT_KINDS.includes(value as Chat['kind']) ? (value as Chat['kind']) : 'direct';
}

export interface GalleryQuery {
  filter: MediaFilter;
  chatJid: string | null;
  query: string;
}

export interface GalleryFolder {
  chatJid: string | null;
  name: string;
  count: number;
  summary: string;
  kind: 'all' | Chat['kind'];
}


export interface MonthGroup {
  key: string;
  label: string;
  meta: string;
  messages: Message[];
}

export interface GalleryWindow {
  start: number;
  end: number;
  offsetTop: number;
  totalHeight: number;
}

export type GalleryRow =
  | { kind: 'month'; key: string; label: string; meta: string; height: number }
  | { kind: 'grid'; key: string; items: Message[]; height: number }
  | { kind: 'docs-header'; key: string; label: string; height: number }
  | { kind: 'docs'; key: string; items: Message[]; height: number };


export const GALLERY_COLUMNS_MIN = 2;
export const GALLERY_COLUMNS_MAX = 5;
export const GALLERY_CARD_MIN_WIDTH = 168;
export const GALLERY_CARD_HEIGHT = 196;
export const GALLERY_ROW_GAP = 12;
export const GALLERY_ROW_HEIGHT = GALLERY_CARD_HEIGHT + GALLERY_ROW_GAP;
export const GALLERY_MONTH_ROW_HEIGHT = 38;
export const GALLERY_DOC_CARD_HEIGHT = 84;
export const GALLERY_DOC_ROW_HEIGHT = GALLERY_DOC_CARD_HEIGHT + GALLERY_ROW_GAP;
export const GALLERY_DOCS_COLUMNS = 2;
export const GALLERY_OVERSCAN_PX = 240;

const MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];
export function chatNameFor(message: Message, chats: Record<string, ChatMeta>): string {
  return chats[message.chat_jid]?.name ?? message.sender_name ?? 'Chat';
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

function sortNewest(messages: readonly Message[]): Message[] {
  return [...messages].sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
}

export function matchesMediaFilter(message: Message, filter: MediaFilter): boolean {
  const category = messageCategory(message);
  if (!category) return false;
  return filter === 'all' || category === filter;
}

/** Filtra y ordena (más reciente primero) la galería según chips, carpeta y búsqueda. */
export function filterGallery(
  messages: readonly Message[],
  query: GalleryQuery,
  chats: Record<string, ChatMeta> = {},
): Message[] {
  const needle = normalizeSearch(query.query);
  return sortNewest(
    messages.filter(
      (message) =>
        matchesMediaFilter(message, query.filter) &&
        (query.chatJid === null || message.chat_jid === query.chatJid) &&
        (!needle || normalizeSearch(searchText(message, chats)).includes(needle)),
    ),
  );
}

/** Carpetas de la columna izquierda: «Todos los chats» y una por conversación. */
export function buildGalleryFolders(
  messages: readonly Message[],
  chats: Record<string, ChatMeta> = {},
  options: { partial?: boolean } = {},
): GalleryFolder[] {
  const partial = options.partial === true;
  const visible = messages.filter((message) => messageCategory(message) !== null);
  const groups = new Map<string, Message[]>();
  for (const message of visible) {
    const list = groups.get(message.chat_jid);
    if (list) list.push(message);
    else groups.set(message.chat_jid, [message]);
  }
  const total = visible.length;
  const folders: GalleryFolder[] = [
    {
      chatJid: null,
      name: 'Todos los chats',
      count: total,
      summary: `${countLabel(total, 'archivo compartido', 'archivos compartidos', partial)}`,
      kind: 'all',
    },
  ];
  const rest = [...groups.entries()]
    .map(([chatJid, list]) => {
      const meta = chats[chatJid];
      return {
        chatJid,
        name: meta?.name ?? chatNameFor(list[0]!, chats),
        count: list.length,
        summary: mediaBreakdown(list, partial).split(' · ').slice(0, 2).join(' · '),
        kind: meta?.kind ?? 'direct',
      } satisfies GalleryFolder;
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
  return [...folders, ...rest];
}

export function monthKey(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** Agrupa por mes natural, de más reciente a más antiguo. */
export function groupByMonth(messages: readonly Message[]): MonthGroup[] {
  const groups = new Map<string, Message[]>();
  for (const message of sortNewest(messages)) {
    const key = monthKey(message.timestamp);
    const list = groups.get(key);
    if (list) list.push(message);
    else groups.set(key, [message]);
  }
  return [...groups.entries()].map(([key, list]) => ({
    key,
    label: monthLabel(list[0]!.timestamp),
    meta: formatGroupMeta(list),
    messages: list,
  }));
}

export function columnsForWidth(width: number): number {
  const step = GALLERY_CARD_MIN_WIDTH + GALLERY_ROW_GAP;
  const columns = Math.floor((Math.max(0, width) + GALLERY_ROW_GAP) / step);
  return Math.max(GALLERY_COLUMNS_MIN, Math.min(GALLERY_COLUMNS_MAX, columns));
}

/** Filas virtualizables: cabeceras de mes, cuadrícula de medios y documentos. */
export function buildGalleryRows(
  messages: readonly Message[],
  columns: number,
  options: { partial?: boolean } = {},
): GalleryRow[] {
  const cols = Math.max(GALLERY_COLUMNS_MIN, Math.floor(columns));
  const docs = messages.filter((message) => messageCategory(message) === 'document');
  const media = messages.filter((message) => messageCategory(message) !== 'document');
  const rows: GalleryRow[] = [];
  const groups = groupByMonth(media);
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex]!;
    const partial = options.partial === true && groupIndex === groups.length - 1;
    rows.push({
      kind: 'month',
      key: `month-${group.key}`,
      label: group.label,
      meta: partial ? formatGroupMeta(group.messages, true) : group.meta,
      height: GALLERY_MONTH_ROW_HEIGHT,
    });
    for (let index = 0; index < group.messages.length; index += cols) {
      rows.push({
        kind: 'grid',
        key: `grid-${group.key}-${index}`,
        items: group.messages.slice(index, index + cols),
        height: GALLERY_ROW_HEIGHT,
      });
    }
  }
  if (docs.length > 0) {
    rows.push({
      kind: 'docs-header',
      key: 'docs-header',
      label: 'Documentos recientes',
      height: GALLERY_MONTH_ROW_HEIGHT,
    });
    for (let index = 0; index < docs.length; index += GALLERY_DOCS_COLUMNS) {
      rows.push({
        kind: 'docs',
        key: `docs-${index}`,
        items: docs.slice(index, index + GALLERY_DOCS_COLUMNS),
        height: GALLERY_DOC_ROW_HEIGHT,
      });
    }
  }
  return rows;
}

/** Ventana visible sobre filas de altura variable con margen de sobrerender. */
export function computeGalleryWindow(
  rows: readonly { height: number }[],
  scrollTop: number,
  viewportHeight: number,
  overscan: number = GALLERY_OVERSCAN_PX,
): GalleryWindow {
  if (rows.length === 0) return { start: 0, end: 0, offsetTop: 0, totalHeight: 0 };
  const tops: number[] = [];
  let totalHeight = 0;
  for (const row of rows) {
    tops.push(totalHeight);
    totalHeight += Math.max(0, row.height);
  }
  const top = Math.max(0, scrollTop);
  const viewStart = top - Math.max(0, overscan);
  const viewEnd = top + Math.max(0, viewportHeight) + Math.max(0, overscan);
  let start = -1;
  let end = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const rowTop = tops[index]!;
    const rowBottom = rowTop + rows[index]!.height;
    if (rowBottom <= viewStart) continue;
    if (rowTop >= viewEnd) break;
    if (start < 0) start = index;
    end = index + 1;
  }
  if (start < 0) {
    return { start: rows.length, end: rows.length, offsetTop: totalHeight, totalHeight };
  }
  return { start, end, offsetTop: tops[start] ?? 0, totalHeight };
}
