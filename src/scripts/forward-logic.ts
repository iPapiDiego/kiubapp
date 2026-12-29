import type { Chat, Message, MessageKind } from '../types/wa';

export const MAX_TARGETS = 5;
/** Envíos (mensajes × chats) que admite una confirmación. */
export const MAX_SENDS = 30;
/** A partir de aquí WhatsApp lo rotula como reenviado muchas veces. */
const FREQUENT_SCORE = 5;
const FORWARDABLE: readonly MessageKind[] = ['text', 'image', 'video', 'audio', 'voice', 'document', 'sticker'];

/**
 * Chats elegibles: hasta 5, sin pasar de 30 envíos; lo «reenviado muchas veces»
 * solo va a uno. Con más de 30 mensajes no queda ninguno.
 */
export function maxTargets(messages: readonly Message[]): number {
  const room = Math.min(MAX_TARGETS, Math.floor(MAX_SENDS / Math.max(1, messages.length)));
  return messages.some((message) => (message.forwarded ?? 0) >= FREQUENT_SCORE) ? Math.min(1, room) : room;
}

/** Pausa variable entre envíos: de 400 a 900 ms. */
export const forwardDelay = (random = Math.random()): number => 400 + Math.round(random * 500);

export interface ForwardRun<T> {
  /** Devuelve falso si no llegó a salir porque ya se había cortado. */
  send: (item: T) => Promise<boolean>;
  stopped: () => boolean;
  pause: () => Promise<void>;
  progress: (done: number) => void;
}

/** Envía de uno en uno con pausa; al cortarse, lo que falta no se toca. */
export async function runForward<T>(items: readonly T[], run: ForwardRun<T>): Promise<number> {
  let done = 0;
  for (const item of items) {
    if (done > 0) await run.pause();
    if (run.stopped() || !(await run.send(item))) break;
    run.progress(++done);
  }
  return done;
}

export function forwardedLabel(score: number | undefined): string {
  if (!score) return '';
  return score >= FREQUENT_SCORE ? 'Reenviado muchas veces' : 'Reenviado';
}

/** Nunca ver una vez, eliminados, llamadas, no compatibles ni envíos sin terminar. */
export function canForward(message: Message): boolean {
  if (message.view_once || message.status === 'pending' || message.status === 'failed') return false;
  if (!FORWARDABLE.includes(message.kind)) return false;
  return message.kind === 'text' ? Boolean(message.text) : message.media !== null;
}

/** Solo personas y grupos: nunca canales, difusión ni estados. */
function writableJid(jid: string): boolean {
  return /^[0-9]+@(s\.whatsapp\.net|lid)$/.test(jid) || /^[0-9]+(-[0-9]+)?@g\.us$/.test(jid);
}

function canReceive(chat: Chat, blocked: ReadonlySet<string> | null): boolean {
  if (!writableJid(chat.jid) || chat.is_community || blocked?.has(chat.jid)) return false;
  // Sin la lista de permisos, los grupos de avisos se dan por cerrados.
  return blocked !== null || !chat.is_announcement;
}

const normalize = (value: string): string =>
  value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

export interface Destinations { recent: Chat[]; groups: Chat[]; contacts: Chat[] }

/** Recientes por actividad, demás grupos escribibles y contactos sin conversación. */
export function destinations(
  chats: readonly Chat[],
  contacts: readonly Chat[],
  query: string,
  blocked: ReadonlySet<string> | null,
  recentLimit = 8,
): Destinations {
  const needle = normalize(query);
  const seen = new Set<string>();
  const usable = [...chats, ...contacts].filter((chat) => {
    if (seen.has(chat.jid) || !canReceive(chat, blocked)) return false;
    seen.add(chat.jid);
    return !needle || normalize(chat.name).includes(needle);
  });
  const recent = usable
    .filter((chat) => chat.last && !chat.contact_only)
    .sort((a, b) => (b.last?.timestamp ?? 0) - (a.last?.timestamp ?? 0))
    .slice(0, needle ? usable.length : recentLimit);
  const shown = new Set(recent.map((chat) => chat.jid));
  const rest = usable.filter((chat) => !shown.has(chat.jid))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return {
    recent,
    groups: rest.filter((chat) => chat.jid.endsWith('@g.us')),
    contacts: rest.filter((chat) => !chat.jid.endsWith('@g.us')),
  };
}

/** Marca o desmarca un destino sin pasar del máximo. */
export function toggleTarget(selected: readonly Chat[], chat: Chat, max = MAX_TARGETS): Chat[] {
  if (selected.some((item) => item.jid === chat.jid)) return selected.filter((item) => item.jid !== chat.jid);
  return selected.length >= max ? [...selected] : [...selected, chat];
}

export type ForwardPreviewKind = 'text' | 'media' | 'document' | 'locked' | 'other';

/** Resumen seguro de un mensaje para la vista previa de Reenviar. */
export interface ForwardMessagePreview {
  kind: ForwardPreviewKind;
  label: string;
  /** Texto o pie visible; vacío en «ver una vez» y en tipos no reenviables. */
  text: string;
  name: string;
  mime: string;
  size: number;
  /** El mensaje trae miniatura incrustada; nunca se descarga nada para mostrarla. */
  thumb: boolean;
}

const EMPTY_PREVIEW = { text: '', name: '', mime: '', size: 0, thumb: false } as const;

const MEDIA_LABEL: Partial<Record<MessageKind, string>> = {
  image: 'Foto', video: 'Vídeo', sticker: 'Sticker', audio: 'Audio', voice: 'Nota de voz',
};

/**
 * Qué se enseñará de un mensaje antes de reenviarlo: texto, miniatura ya
 * disponible o documento. «Ver una vez» nunca expone ni texto ni adjunto.
 */
export function forwardPreview(message: Message): ForwardMessagePreview {
  if (message.view_once) {
    return { kind: 'locked', label: 'Ver una vez', ...EMPTY_PREVIEW };
  }
  const media = message.media;
  const caption = (message.caption ?? message.text ?? '').trim();
  if (message.kind === 'text') {
    return { kind: 'text', label: 'Texto', ...EMPTY_PREVIEW, text: (message.text ?? '').trim() };
  }
  if (message.kind === 'document') {
    return {
      kind: 'document', label: 'Documento', ...EMPTY_PREVIEW,
      text: (message.caption ?? '').trim(),
      name: media?.file_name || 'Documento',
      mime: media?.mime ?? '',
      size: media?.size ?? 0,
      thumb: Boolean(media?.has_thumb),
    };
  }
  const label = MEDIA_LABEL[message.kind];
  if (label) {
    return {
      kind: 'media', label, ...EMPTY_PREVIEW,
      text: caption,
      name: media?.file_name ?? '',
      mime: media?.mime ?? '',
      size: media?.size ?? 0,
      thumb: Boolean(media?.has_thumb),
    };
  }
  return { kind: 'other', label: 'Mensaje', ...EMPTY_PREVIEW };
}

/** Primeras vistas previas de un reenvío y cuántos mensajes quedan fuera. */
export function forwardPreviewList(
  messages: readonly Message[],
  visible = 4,
): { items: { id: string; preview: ForwardMessagePreview }[]; more: number } {
  const count = Math.max(0, Math.min(messages.length, Math.floor(visible)));
  const items = messages.slice(0, count).map((message) => ({
    id: message.id,
    preview: forwardPreview(message),
  }));
  return { items, more: Math.max(0, messages.length - items.length) };
}

/** Filas de destino pintadas a la vez; el resto aparece con «Mostrar más». */
export const TARGET_PAGE = 40;

/** Suma de chats de las tres secciones de destinos. */
export function destinationsTotal(list: Destinations): number {
  return list.recent.length + list.groups.length + list.contacts.length;
}

/** Recorta las secciones en orden (recientes, grupos, contactos) hasta `limit`. */
export function limitDestinations(list: Destinations, limit: number): Destinations {
  let left = Math.max(0, Math.floor(limit));
  const take = (chats: Chat[]): Chat[] => {
    const slice = chats.slice(0, left);
    left -= slice.length;
    return slice;
  };
  return { recent: take(list.recent), groups: take(list.groups), contacts: take(list.contacts) };
}

/** Siguiente tramo de filas visibles, sin pasar del total. */
export function nextTargetLimit(limit: number, total: number, page = TARGET_PAGE): number {
  const next = Math.max(page, Math.floor(limit) + page);
  return Math.min(Math.max(0, Math.floor(total)), next);
}
