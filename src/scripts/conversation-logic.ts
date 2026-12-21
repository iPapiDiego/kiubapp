import type { Chat, Message, MessageStatusEvent, Reaction } from '../types/wa';

export interface DayGroup {
  key: string;
  label: string;
  messages: Message[];
}

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const KIND_LABEL: Record<Message['kind'], string> = {
  text: 'Mensaje',
  image: '📷 Foto',
  video: '📹 Vídeo',
  audio: '🎤 Audio',
  voice: '🎤 Audio',
  document: '📄 Documento',
  sticker: 'Sticker',
  location: '📍 Ubicación',
  live_location: 'Ubicación en vivo',
  contact: 'Contacto',
  poll: 'Encuesta',
  group_invite: 'Invitación a grupo',
  ptv: 'Videomensaje',
  product: 'Producto',
  order: 'Pedido',
  newsletter_invite: 'Invitación a canal',
  event: 'Evento',
  deleted: 'Mensaje eliminado',
  unsupported: 'Mensaje no compatible',
};

/** Canales y listas de difusión se muestran en modo solo lectura. */
export function isReadOnlyKind(kind: Chat['kind']): boolean {
  return kind === 'channel' || kind === 'broadcast';
}

/** Texto de estado de la cabecera; solo directos muestran en línea y canales no cifran. */
export function conversationStatusText(
  kind: Chat['kind'],
  presence: { typing: boolean; online: boolean | null },
): string {
  if (kind === 'channel') return '';
  if (kind === 'direct' && presence.online) return 'En línea · Cifrado de extremo a extremo';
  if (presence.typing) return 'Escribiendo…';
  return 'Cifrado de extremo a extremo';
}

export function sortMessages(messages: readonly Message[]): Message[] {
  return [...messages].sort(
    (a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id),
  );
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function dayKey(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function dayLabel(timestamp: number, nowSeconds: number): string {
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const diff = Math.round((startOfDay(nowSeconds) - startOfDay(timestamp)) / 86_400_000);
  if (diff <= 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  const year = date.getFullYear() !== now.getFullYear() ? ` de ${date.getFullYear()}` : '';
  return `${date.getDate()} de ${MONTHS[date.getMonth()]}${year}`;
}

/** Agrupa mensajes ascendentes por día con separadores tipo WhatsApp. */
export function groupMessagesByDay(
  messages: readonly Message[],
  nowSeconds: number,
): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const message of sortMessages(messages)) {
    const key = dayKey(message.timestamp);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.messages.push(message);
      continue;
    }
    groups.push({ key, label: dayLabel(message.timestamp, nowSeconds), messages: [message] });
  }
  return groups;
}

export function formatClock(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${pad(total % 60)}`;
}

/** Mensajes salientes usan el uuid sin guiones en mayúsculas (contrato sidecar). */
export function messageIdForClient(clientId: string): string {
  return clientId.replace(/-/g, '').toUpperCase();
}

export function messagePreview(message: Message): string {
  if (message.kind === 'deleted') return 'Mensaje eliminado';
  const body = (message.text ?? message.caption ?? '').trim();
  if (body) return Array.from(body).slice(0, 120).join('');
  return KIND_LABEL[message.kind] ?? 'Mensaje no compatible';
}

export interface PendingInput {
  chatJid: string;
  text: string;
  replyTo?: Message | null;
  clientId: string;
  timestamp: number;
}

/** Crea la burbuja optimista pending antes de que responda el sidecar. */
export function createPendingMessage(input: PendingInput): Message {
  return {
    id: messageIdForClient(input.clientId),
    chat_jid: input.chatJid,
    sender_jid: '',
    sender_name: 'Tú',
    from_me: true,
    timestamp: input.timestamp,
    kind: 'text',
    text: input.text,
    caption: null,
    media: null,
    quoted: input.replyTo
      ? {
          id: input.replyTo.id,
          sender_name: input.replyTo.from_me ? 'Tú' : input.replyTo.sender_name,
          preview: messagePreview(input.replyTo),
        }
      : null,
    reactions: [],
    status: 'pending',
    edited: false,
    starred: false,
  };
}

type MessageStatus = Message['status'];
type RankedStatus = Exclude<MessageStatus, null | 'failed'>;

const STATUS_RANK: Record<RankedStatus, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

/**
 * Estado que conserva un mensaje tras un recibo o upsert.
 * Los propios nunca retroceden; `failed` solo sustituye a `pending` y cede
 * ante `delivered` o `read`.
 */
export function resolveMessageStatus(
  current: MessageStatus,
  incoming: MessageStatus,
  fromMe: boolean,
): MessageStatus {
  if (!fromMe) return incoming;
  if (incoming === null || incoming === current) return current;
  if (current === null) return incoming;
  if (incoming === 'failed') return current === 'pending' ? 'failed' : current;
  if (current === 'failed') {
    return incoming === 'delivered' || incoming === 'read' ? incoming : current;
  }
  return STATUS_RANK[incoming] > STATUS_RANK[current] ? incoming : current;
}

export function upsertMessage(messages: readonly Message[], incoming: Message): Message[] {
  const index = messages.findIndex((item) => item.id === incoming.id);
  if (index < 0) return sortMessages([...messages, incoming]);
  const existing = messages[index]!;
  const next = messages.slice();
  next[index] = {
    ...incoming,
    status: resolveMessageStatus(
      existing.status,
      incoming.status,
      existing.from_me || incoming.from_me,
    ),
  };
  return sortMessages(next);
}

export function applyStatusEvent(
  messages: readonly Message[],
  event: Pick<MessageStatusEvent, 'ids' | 'status'>,
): Message[] {
  const ids = new Set(event.ids);
  return messages.map((message) => {
    if (!ids.has(message.id)) return message;
    const status = resolveMessageStatus(message.status, event.status, message.from_me);
    return status === message.status ? message : { ...message, status };
  });
}

/** Sustituye la pending local (id derivado del client_id) por el mensaje confirmado. */
export function reconcileSent(
  messages: readonly Message[],
  clientId: string,
  confirmed: Message,
): Message[] {
  const localId = messageIdForClient(clientId);
  const status = messages
    .filter((item) => item.id === localId || item.id === confirmed.id)
    .reduce(
      (next, item) =>
        resolveMessageStatus(item.status, next, item.from_me || confirmed.from_me),
      confirmed.status,
    );
  const rest = messages.filter((item) => item.id !== localId && item.id !== confirmed.id);
  return sortMessages([...rest, { ...confirmed, status }]);
}

export function removeMessage(messages: readonly Message[], id: string): Message[] {
  return messages.filter((message) => message.id !== id);
}

export function applyReactionEvent(
  messages: readonly Message[],
  messageId: string,
  reactions: readonly Reaction[],
): Message[] {
  return messages.map((message) =>
    message.id === messageId ? { ...message, reactions: [...reactions] } : message,
  );
}

/** Alterna la reacción propia (emoji vacío o repetido la quita). */
export function toggleMyReaction(
  reactions: readonly Reaction[],
  emoji: string,
): Reaction[] {
  const next: Reaction[] = reactions.map((reaction) => ({ ...reaction }));
  const mine = next.find((reaction) => reaction.from_me);
  if (emoji === '') {
    if (!mine) return next;
    mine.count -= 1;
    if (mine.count <= 0) return next.filter((reaction) => reaction !== mine);
    mine.from_me = false;
    return next;
  }
  if (mine && mine.emoji === emoji) {
    mine.count -= 1;
    if (mine.count <= 0) return next.filter((reaction) => reaction !== mine);
    mine.from_me = false;
    return next;
  }
  if (mine) {
    mine.count -= 1;
    mine.from_me = false;
    if (mine.count <= 0) next.splice(next.indexOf(mine), 1);
  }
  const existing = next.find((reaction) => reaction.emoji === emoji);
  if (existing) {
    existing.count += 1;
    existing.from_me = true;
  } else {
    next.push({ emoji, count: 1, from_me: true });
  }
  return next;
}

/** Borradores en memoria por chat; se limpian al enviar o bloquear. */
export class DraftStore {
  private drafts = new Map<string, string>();

  get(chatJid: string): string {
    return this.drafts.get(chatJid) ?? '';
  }

  set(chatJid: string, value: string): void {
    if (value === '') this.drafts.delete(chatJid);
    else this.drafts.set(chatJid, value);
  }

  clear(chatJid: string): void {
    this.drafts.delete(chatJid);
  }

  clearAll(): void {
    this.drafts.clear();
  }

  size(): number {
    return this.drafts.size;
  }
}

const ROW_PADDING = 4;
const BUBBLE_PADDING = 24;
const BUBBLE_BORDER = 2;
const CHILD_GAP = 4;
const META_HEIGHT = 16;
const LINE_HEIGHT = 20;
const QUOTE_HEIGHT = 44;
const CHAR_WIDTH = 7;
const MEDIA_KINDS: ReadonlySet<Message['kind']> = new Set([
  'image', 'video', 'audio', 'voice', 'document', 'sticker',
]);

export interface HeightEstimateOptions {
  group?: readonly Message[];
  /** Ancho visible de la lista en px; sin valor usa un escritorio típico. */
  width?: number;
}

export interface ScrollAnchor {
  key: string;
  /** Distancia entre el inicio de la fila y el borde superior del viewport. */
  offset: number;
}

function estimateTextLines(text: string, charsPerLine: number): number {
  const limit = Math.max(8, Math.floor(charsPerLine));
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    lines += Math.max(1, Math.ceil(Array.from(paragraph).length / limit));
  }
  return lines;
}

function mediaCaption(message: Message, group: readonly Message[]): string {
  if (group.length > 1) {
    for (let i = group.length - 1; i >= 0; i -= 1) {
      const value = group[i]?.caption?.trim();
      if (value) return value;
    }
    return '';
  }
  return message.caption?.trim() ?? '';
}

function mediaHeight(message: Message, group: readonly Message[], innerWidth: number): number {
  if (message.media === null && MEDIA_KINDS.has(message.kind)) return 46;
  if (message.kind === 'image') {
    if (group.length > 1) {
      const tileWidth = Math.max(60, (innerWidth - 8) / 2);
      const rows = Math.ceil(group.length / 2);
      return rows * ((tileWidth * 10) / 16) + (rows - 1) * 8;
    }
    return (Math.min(288, innerWidth) * 3) / 4;
  }
  if (message.kind === 'video') return 192;
  if (message.kind === 'audio' || message.kind === 'voice') return 36;
  if (message.kind === 'document') return 90;
  if (message.kind === 'sticker') return 176;
  return 62;
}

/** Altura estimada para la virtualización antes de medir el DOM real. */
export function estimateMessageHeight(
  message: Message,
  options: HeightEstimateOptions = {},
): number {
  const group = options.group && options.group.length > 1 ? options.group : [];
  const listWidth = options.width && options.width > 0 ? options.width : 720;
  const contentWidth = Math.max(200, listWidth - 48);
  const bubbleMax = contentWidth * 0.72;
  const padH = message.from_me ? 32 : 24;
  const quote = message.quoted ? QUOTE_HEIGHT : 0;
  const reactions = message.reactions.length > 0
    ? 12 + (Math.ceil(message.reactions.length / 4) - 1) * 24
    : 0;
  if (message.kind === 'deleted') return 50 + LINE_HEIGHT + quote + reactions;
  if (message.kind === 'text') {
    const body = message.text ?? '';
    const inner = Math.max(80, bubbleMax - padH - BUBBLE_BORDER - 8);
    const lines = body.trim() ? estimateTextLines(body, inner / CHAR_WIDTH) : 0;
    const bodyHeight = lines > 0 ? CHILD_GAP + lines * LINE_HEIGHT : 0;
    return ROW_PADDING + BUBBLE_PADDING + BUBBLE_BORDER + META_HEIGHT
      + quote + bodyHeight + reactions;
  }
  const isVoice = message.kind === 'voice' || message.kind === 'audio';
  const isSticker = message.kind === 'sticker';
  const paddingV = isSticker ? 0 : BUBBLE_PADDING;
  const border = isSticker ? 0 : BUBBLE_BORDER;
  const mediaInner = Math.max(120, Math.min(444, bubbleMax) - padH - BUBBLE_BORDER);
  const mediaH = mediaHeight(message, group, mediaInner);
  const caption = mediaCaption(message, group);
  let bubbleWidth = Math.min(288 + padH + BUBBLE_BORDER, bubbleMax);
  if (isSticker) bubbleWidth = 176;
  else if (message.kind === 'image' && group.length > 1) {
    bubbleWidth = Math.min(444, bubbleMax);
  } else if (isVoice) bubbleWidth = Math.min(300, bubbleMax);
  const bubblePadH = isSticker ? 0 : padH + BUBBLE_BORDER;
  const captionInner = Math.max(
    80,
    bubbleWidth - bubblePadH - (isVoice ? 0 : 56) - 8,
  );
  const captionLines = caption ? estimateTextLines(caption, captionInner / CHAR_WIDTH) : 0;
  const bottom = captionLines > 0
    ? CHILD_GAP + captionLines * LINE_HEIGHT
    : isVoice ? 0 : CHILD_GAP + META_HEIGHT;
  return ROW_PADDING + paddingV + border + quote + mediaH + bottom + reactions;
}

function rowAtOffset(offsets: readonly number[], y: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((offsets[mid] ?? 0) <= y) low = mid + 1;
    else high = mid;
  }
  return Math.min(offsets.length - 1, Math.max(0, low - 1));
}

/** Fila visible en el borde superior del viewport; se usa como ancla de scroll. */
export function pickScrollAnchor(
  keys: readonly string[],
  offsets: readonly number[],
  scrollTop: number,
): ScrollAnchor | null {
  if (keys.length === 0) return null;
  const index = Math.min(keys.length - 1, rowAtOffset(offsets, scrollTop));
  const key = keys[index];
  if (key === undefined) return null;
  return { key, offset: (offsets[index] ?? 0) - scrollTop };
}

/**
 * Calcula el scrollTop que conserva el offset visible del ancla cuando se
 * anteponen filas o cambian las alturas por encima del viewport.
 */
export function resolveAnchoredScrollTop(
  keys: readonly string[],
  offsets: readonly number[],
  anchor: ScrollAnchor,
  maxScrollTop: number,
): number | null {
  const index = keys.indexOf(anchor.key);
  if (index < 0) return null;
  const target = (offsets[index] ?? 0) - anchor.offset;
  return Math.min(Math.max(0, target), Math.max(0, maxScrollTop));
}
