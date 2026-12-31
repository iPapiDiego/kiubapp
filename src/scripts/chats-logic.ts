import type { Chat } from '../types/wa';
import { lastActivity } from './call-log';

/** Filtros disponibles en la cabecera de la lista de chats. */
export type ChatFilter = 'all' | 'unread' | 'favorites' | 'groups';

/** Sección de la barra lateral a la que pertenece un chat activo. */
export type ChatSection = 'chats' | 'channels' | 'communities';

/** Cubetas separadas: un chat activo solo puede estar en una sección. */
export interface ChatBuckets {
  chats: Chat[];
  channels: Chat[];
  communities: Chat[];
  archived: Chat[];
}

export function emptyChatBuckets(): ChatBuckets {
  return { chats: [], channels: [], communities: [], archived: [] };
}

/** Clasifica un chat activo por tipo y pertenencia a comunidad. */
export function chatSection(chat: Chat): ChatSection {
  if (chat.kind === 'channel') return 'channels';
  if (chat.kind === 'group' && (chat.is_community || Boolean(chat.community_jid))) return 'communities';
  return 'chats';
}

/** Sección que debe abrirse para mostrar un chat (Archivados si está archivado). */
export function chatRouteSection(chat: Chat | null | undefined, jid = ''): 'chats' | 'channels' | 'communities' | 'archived' {
  if (chat?.archived) return 'archived';
  if (chat) return chatSection(chat);
  if (jid.endsWith('@newsletter')) return 'channels';
  return 'chats';
}

/** Pone cada chat en su cubeta y lo quita de las demás; nunca se duplica. */
export function placeChatInBuckets(buckets: ChatBuckets, chat: Chat): ChatBuckets {
  const rest = removeChatFromBuckets(buckets, chat.jid);
  if (chat.archived) return { ...rest, archived: sortChats([...rest.archived, chat]) };
  const section = chatSection(chat);
  return { ...rest, [section]: sortChats([...rest[section], chat]) };
}

export function removeChatFromBuckets(buckets: ChatBuckets, jid: string): ChatBuckets {
  return {
    chats: removeChat(buckets.chats, jid),
    channels: removeChat(buckets.channels, jid),
    communities: removeChat(buckets.communities, jid),
    archived: removeChat(buckets.archived, jid),
  };
}

/** Desarchiva moviendo el chat a la sección que le corresponde; null si no existe. */
export function unarchiveInBuckets(buckets: ChatBuckets, jid: string): ChatBuckets | null {
  const chat = buckets.archived.find((item) => item.jid === jid);
  if (!chat) return null;
  return placeChatInBuckets(buckets, { ...chat, archived: false });
}

/** Mientras la primera carga está incompleta no se publica una suma parcial como cifra real. */
let inboxIncomplete = false;

/** Marca la lista de chats como incompleta (primera carga por páginas) o completa. */
export function setInboxIncomplete(value: boolean): void {
  inboxIncomplete = value;
}

function sumUnread(chats: readonly Chat[]): number {
  return chats.reduce((sum, chat) => (chat.muted ? sum : sum + (chat.unread > 0 ? 1 : 0)), 0);
}

/** No leídos de una sección: los silenciados no suman; 0 mientras la lista está incompleta. */
export function unreadTotalFor(chats: readonly Chat[]): number {
  return inboxIncomplete ? 0 : sumUnread(chats);
}

/** Chats con no leídos de una sección ajena a la carga por páginas de la lista de chats. */
export function unreadTotalOfSection(chats: readonly Chat[]): number {
  return sumUnread(chats);
}

export interface ChatsViewParams {
  filter: ChatFilter;
  query: string;
  archived: boolean;
}

export interface ChatFilterCounts {
  all: number;
  unread: number;
  favorites: number;
  groups: number;
}

export interface VirtualWindow {
  start: number;
  end: number;
  offsetTop: number;
  totalHeight: number;
}

export interface VirtualWindowInput {
  scrollTop: number;
  viewportHeight: number;
  count: number;
  rowHeight?: number;
  overscan?: number;
}

/** Altura base de una fila de la lista (64 px; escala con text-scale.ts). */
export const CHAT_ROW_HEIGHT = 64;
/** Valor por defecto histórico de computeVirtualWindow; la lista pasa rowHeight explícito. */
const DEFAULT_VIRTUAL_ROW_HEIGHT = 78;
export const CHAT_OVERSCAN = 5;
export const SEARCH_DEBOUNCE_MS = 150;
/** Tamaño pedido por página; el sidecar puede devolver menos con `next_cursor` (límite máximo 500). */
export const CHATS_PAGE_LIMIT = 500;

const MONTHS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

/** Solo los chats directos tienen presencia en línea; los grupos sí muestran escritura. */
export function supportsOnlinePresence(kind: Chat['kind']): boolean {
  return kind === 'direct';
}

/** Los eventos de presencia solo guardan estado en línea para usuarios directos/LID. */
export function isDirectPresenceJid(jid: string): boolean {
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

/** Normaliza texto para búsquedas sin distinguir mayúsculas ni acentos. */
export function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesSearch(chat: Chat, query: string): boolean {
  const needle = normalizeSearch(query);
  return !needle || normalizeSearch(chat.name).includes(needle);
}

export function matchesFilter(chat: Chat, filter: ChatFilter): boolean {
  if (filter === 'unread') return chat.unread > 0;
  if (filter === 'favorites') return chat.favorite;
  if (filter === 'groups') return chat.kind === 'group';
  return true;
}

export function matchesView(chat: Chat, view: ChatsViewParams): boolean {
  return (
    chat.archived === view.archived &&
    matchesFilter(chat, view.filter) &&
    matchesSearch(chat, view.query)
  );
}

function lastTimestamp(chat: Chat): number {
  return lastActivity(chat)?.timestamp ?? 0;
}

function isEmptyGroup(chat: Chat): boolean {
  return chat.kind === 'group' && !lastActivity(chat);
}

/** Fijados primero y, dentro de cada grupo, por último mensaje más reciente.
 *  Los grupos sin mensajes quedan al final. */
export function sortChats(chats: readonly Chat[]): Chat[] {
  return [...chats].sort(
    (a, b) =>
      Number(isEmptyGroup(a)) - Number(isEmptyGroup(b)) ||
      Number(b.pinned) - Number(a.pinned) ||
      lastTimestamp(b) - lastTimestamp(a) ||
      a.name.localeCompare(b.name, 'es'),
  );
}

export function applyChatsView(chats: readonly Chat[], view: ChatsViewParams): Chat[] {
  return sortChats(chats.filter((chat) => matchesView(chat, view)));
}

export function chatFilterCounts(chats: readonly Chat[]): ChatFilterCounts {
  const active = chats.filter((chat) => !chat.archived);
  return {
    all: active.length,
    unread: active.filter((chat) => chat.unread > 0).length,
    favorites: active.filter((chat) => chat.favorite).length,
    groups: active.filter((chat) => chat.kind === 'group').length,
  };
}

/** Inserta o actualiza un chat y lo saca de la vista si deja de cumplirla. */
export function upsertChat(
  chats: readonly Chat[],
  incoming: Chat,
  view?: ChatsViewParams,
): Chat[] {
  const rest = chats.filter((chat) => chat.jid !== incoming.jid);
  if (view && !matchesView(incoming, view)) return rest;
  return sortChats([...rest, incoming]);
}

/**
 * Añade a la lista ya pintada solo los chats nuevos de la página siguiente,
 * conservando las filas existentes en su sitio. `seen` evita duplicados entre páginas.
 */
export function appendChatPage(
  current: readonly Chat[],
  page: readonly Chat[],
  seen?: Set<string>,
): Chat[] {
  const next = [...current];
  const present = new Set(current.map((chat) => chat.jid));
  for (const chat of page) {
    if (!chat || typeof chat.jid !== 'string') continue;
    if (seen?.has(chat.jid)) continue;
    seen?.add(chat.jid);
    if (present.has(chat.jid)) continue;
    present.add(chat.jid);
    next.push(chat);
  }
  return next;
}

export function removeChat(chats: readonly Chat[], jid: string): Chat[] {
  return chats.filter((chat) => chat.jid !== jid);
}

/** Devuelve un chat archivado a la lista activa; null si no estaba archivado. */
export function unarchiveChat(
  active: readonly Chat[],
  archived: readonly Chat[],
  jid: string,
): { active: Chat[]; archived: Chat[] } | null {
  const chat = archived.find((item) => item.jid === jid);
  if (!chat) return null;
  return {
    active: upsertChat(active, { ...chat, archived: false }),
    archived: removeChat(archived, jid),
  };
}

/** Hora relativa de la lista: hoy HH:MM, ayer «Ayer», resto «d mmm». */
export function formatChatTime(timestamp: number, nowSeconds: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (dayDiff <= 0) {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  }
  if (dayDiff === 1) return 'Ayer';
  const day = date.getDate();
  const month = MONTHS[date.getMonth()];
  if (date.getFullYear() !== now.getFullYear()) {
    return `${day} ${month} ${date.getFullYear()}`;
  }
  return `${day} ${month}`;
}

type GraphemeSegmenter = new (
  locale?: string,
  options?: { granularity: 'grapheme' },
) => { segment(input: string): Iterable<{ segment: string }> };

const segmenterCtor = (Intl as unknown as { Segmenter?: GraphemeSegmenter }).Segmenter;
const graphemeSegmenter = segmenterCtor
  ? new segmenterCtor(undefined, { granularity: 'grapheme' })
  : null;
const INITIAL_CHAR = /[\p{L}\p{N}]/u;
const EMOJI_CHAR = /\p{Extended_Pictographic}|\uFE0F|\u20E3/u;

function graphemes(value: string): string[] {
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(value), (part) => part.segment);
  }
  return Array.from(value);
}

function isInitialGrapheme(grapheme: string): boolean {
  return !EMOJI_CHAR.test(grapheme) && INITIAL_CHAR.test(grapheme);
}

/** Iniciales del avatar: letras o números por grafema, ignorando emojis y símbolos. */
export function initialsFor(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => graphemes(word).filter(isInitialGrapheme))
    .filter((letters) => letters.length > 0);
  if (words.length === 0) return '?';
  const picked =
    words.length === 1
      ? words[0]!.slice(0, 2)
      : [words[0]![0]!, words[1]![0]!];
  return picked.join('').toUpperCase();
}

export function formatUnread(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/** Calcula la ventana visible de la lista virtualizada y sus espaciadores. */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const rowHeight = input.rowHeight ?? DEFAULT_VIRTUAL_ROW_HEIGHT;
  const overscan = input.overscan ?? CHAT_OVERSCAN;
  const count = Math.max(0, input.count);
  const viewportHeight = Math.max(0, input.viewportHeight);
  const totalHeight = count * rowHeight;
  if (count === 0 || rowHeight <= 0) {
    return { start: 0, end: 0, offsetTop: 0, totalHeight };
  }
  const scrollTop = Math.min(Math.max(0, input.scrollTop), Math.max(0, totalHeight - viewportHeight));
  const start = Math.min(
    count,
    Math.max(0, Math.floor(scrollTop / rowHeight) - overscan),
  );
  const visibleEnd = Math.ceil((scrollTop + viewportHeight) / rowHeight);
  const end = Math.min(count, Math.max(start, visibleEnd + overscan));
  return { start, end, offsetTop: start * rowHeight, totalHeight };
}

/** Conserva el desplazamiento al ocultar o recrear una lista virtual. */
export function observeVirtualViewport(
  element: HTMLElement,
  readScroll: () => number,
  writeScroll: (value: number) => void,
  writeHeight: (value: number) => void,
): () => void {
  let needsRestore = true;
  const update = (): void => {
    const height = element.clientHeight;
    if (!height) { needsRestore = true; return; }
    writeHeight(height);
    if (needsRestore) {
      element.scrollTop = readScroll();
      writeScroll(element.scrollTop);
      needsRestore = false;
    }
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(element);
  return () => observer.disconnect();
}

/** Índice absoluto pintado en la ventana virtual, o null si queda fuera. */
export function paintedIndex(
  index: number,
  window: Pick<VirtualWindow, 'start' | 'end'>,
): number | null {
  return index < 0 || index < window.start || index >= window.end ? null : index;
}

/**
 * `true` si la fila trae un mensaje ajeno nuevo: quien «escribía» ya escribió, aunque
 * WhatsApp no avise de que paró y el sidecar tarde hasta 10 s en caducarlo.
 */
export function answeredTyping(previous: Pick<Chat, 'last'> | null, next: Pick<Chat, 'last'>): boolean {
  const last = next.last;
  if (!last || last.from_me) return false;
  return last.timestamp > (previous?.last?.timestamp ?? 0)
    || (last.timestamp === previous?.last?.timestamp && last.preview !== previous.last.preview);
}
