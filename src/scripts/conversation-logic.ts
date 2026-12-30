import { typingText } from './group-authors';
import {
  SYSTEM_FALLBACK_LABEL, WAITING_PREVIEW_TEXT,
} from './message-kinds';
import { richSummary } from './rich-message';
import type {
  Chat, ChatPresenceState, Message, MessageStatusEvent, PresenceEvent, Reaction,
} from '../types/wa';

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
  unsupported: 'Ábrelo en tu teléfono para verlo',
  waiting: WAITING_PREVIEW_TEXT,
  system: SYSTEM_FALLBACK_LABEL,
};

/** Canales y listas de difusión se muestran en modo solo lectura. */
export function isReadOnlyKind(kind: Chat['kind']): boolean {
  return kind === 'channel' || kind === 'broadcast';
}

/** Texto de estado de la cabecera; solo directos muestran en línea y canales no cifran. */
export function conversationStatusText(
  kind: Chat['kind'],
  presence: ChatPresenceState,
  now: Date = new Date(),
): string {
  if (kind === 'channel') return '';
  if (presence.typing) return presence.typing_by?.length ? typingText(presence.typing_by) : 'Escribiendo…';
  if (kind === 'direct' && presence.online) return 'En línea · Cifrado de extremo a extremo';
  if (kind === 'direct' && presence.online === false && presence.last_seen) {
    return lastSeenText(presence.last_seen, now);
  }
  return 'Cifrado de extremo a extremo';
}

function lastSeenText(timestamp: number, now: Date): string {
  const date = new Date(timestamp * 1000);
  const days = Math.round((startOfDay(now.getTime() / 1000) - startOfDay(timestamp)) / 86_400_000);
  const day = days === 0 ? 'hoy' : days === 1 ? 'ayer'
    : `el ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
  return `Últ. vez ${day} a las ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Anota los cambios en vivo mientras hay una carga en curso, para reaplicarlos
 * sobre una respuesta que pudo generarse antes de que llegaran.
 */
export function createLiveJournal<T>() {
  let open = 0;
  const changes = new Map<unknown, (value: T) => T>();
  return {
    begin(): () => void {
      open += 1;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        open = Math.max(0, open - 1);
        if (open === 0) changes.clear();
      };
    },
    /** Con `key`, solo se conserva el último cambio de esa clave. */
    record(change: (value: T) => T, key: unknown = change): void {
      if (open === 0) return;
      changes.delete(key);
      changes.set(key, change);
    },
    replay(value: T): T {
      let current = value;
      for (const change of changes.values()) current = change(current);
      return current;
    },
    clear(): void { changes.clear(); },
  };
}

/** El sidecar envía el estado completo: null significa que ya no se sabe. */
export function presenceFromEvent(kind: Chat['kind'] | undefined, event: PresenceEvent): ChatPresenceState {
  const direct = kind === 'direct';
  return {
    typing: event.typing === true,
    ...(kind === 'group' && event.typing_by ? { typing_by: event.typing_by } : {}),
    online: direct ? event.online : null,
    last_seen: direct ? (event.last_seen ?? null) : null,
  };
}

/**
 * La lista de mensajes está al final (o aún no existe). Con `root`, mira el
 * registro dentro de ese panel; sin raíz, el de la conversación única.
 */
export function atConversationBottom(root?: ParentNode | null): boolean {
  const log = root
    ? root.querySelector<HTMLElement>('[role="log"]')
    : document.querySelector<HTMLElement>('#conversation-slot [role="log"]');
  if (!log) return true;
  return log.scrollHeight - log.scrollTop - log.clientHeight < 64;
}

/** La sección de chats está tapada por otra vista. */
export function chatViewHidden(): boolean {
  return !!document.querySelector<HTMLElement>('#shell-content-area')?.hidden
    || !!document.querySelector<HTMLElement>('#chats-view')?.hidden;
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

function isRtlCode(codePoint: number): boolean {
  return (codePoint >= 0x0590 && codePoint <= 0x08ff)
    || (codePoint >= 0xfb1d && codePoint <= 0xfdff)
    || (codePoint >= 0xfe70 && codePoint <= 0xfeff);
}

function isLtrLetter(codePoint: number): boolean {
  if ((codePoint >= 0x41 && codePoint <= 0x5a) || (codePoint >= 0x61 && codePoint <= 0x7a)) {
    return true;
  }
  return (codePoint >= 0x00c0 && codePoint <= 0x02af)
    || (codePoint >= 0x0370 && codePoint <= 0x058f)
    || (codePoint >= 0x0900 && codePoint <= 0x1fff)
    || (codePoint >= 0x2c00 && codePoint <= 0xd7ff);
}

/** Dirección del primer carácter fuerte del texto (LTR por defecto). */
export function textDirection(text: string | null | undefined): 'ltr' | 'rtl' {
  if (!text) return 'ltr';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (isRtlCode(code)) return 'rtl';
    if (isLtrLetter(code)) return 'ltr';
  }
  return 'ltr';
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
  if (message.kind === 'waiting') return WAITING_PREVIEW_TEXT;
  if (message.kind === 'unsupported' && message.view_once) return 'Visualización única';
  const rich = richSummary(message);
  if (rich) return rich;
  const body = (message.text ?? message.caption ?? '').trim();
  if (body) return Array.from(body).slice(0, 120).join('');
  return KIND_LABEL[message.kind] ?? 'Ábrelo en tu teléfono para verlo';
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
          // Responder en privado: la cita es de otro chat (el grupo).
          ...(input.replyTo.chat_jid !== input.chatJid ? { chat_jid: input.replyTo.chat_jid } : {}),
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
    // Sustituir la espera conserva su sitio y su fecha en la lista.
    timestamp: existing.kind === 'waiting' && incoming.kind !== 'waiting'
      ? existing.timestamp
      : incoming.timestamp,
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
    this.drafts.delete(chatJid);
    if (value === '') return;
    this.drafts.set(chatJid, value);
    if (this.drafts.size > 500) {
      const oldest = this.drafts.keys().next().value;
      if (oldest !== undefined) this.drafts.delete(oldest);
    }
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

export { estimateMessageHeight, type HeightEstimateOptions } from './conversation-height';

export interface ScrollAnchor {
  key: string;
  /** Distancia entre el inicio de la fila y el borde superior del viewport. */
  offset: number;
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
