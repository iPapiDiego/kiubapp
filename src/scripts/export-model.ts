/**
 * Modelo puro de la exportación a PDF: ordena, agrupa por día y resume cada
 * mensaje sin tocar la red ni generar HTML. La vista pinta el texto con
 * RichText; aquí solo se preparan cadenas y metadatos para imprimir.
 */
import type {
  ExportDay, ExportDocument, ExportEntry, ExportLink, ExportPhotoInput, ExportQuote,
  ExportReaction,
} from '../types/export';
import type { Message, MessageKind } from '../types/wa';
import { dayKey, formatClock, formatDuration, sortMessages, textDirection } from './conversation-logic';
import { forwardedLabel } from './forward-logic';
import { authorName } from './group-authors';
import { SYSTEM_FALLBACK_LABEL, WAITING_PREVIEW_TEXT } from './message-kinds';
import { richSummary } from './rich-message';

export const EXPORT_MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;

/** Un texto más largo que esto puede continuar en la página siguiente. */
export const EXPORT_LONG_TEXT_LIMIT = 1200;
export const EXPORT_LONG_LINE_LIMIT = 18;

export const EXPORT_BLOCKED_PRESENTATION =
  'No se puede exportar con el modo presentación activo. Apágalo para exportar.';
export const EXPORT_BLOCKED_LOCKED =
  'No se puede exportar con la app bloqueada. Desbloquéala para exportar.';
export const EXPORT_EMPTY_MESSAGE = 'No hay mensajes seleccionados para exportar.';
export const EXPORT_UNAVAILABLE_MESSAGE =
  'No se pudo abrir el diálogo de impresión. Inténtalo de nuevo.';

/** Motivo visible cuando no se puede exportar; el bloqueo manda. */
export function exportBlockedReason(presentation: boolean, locked: boolean): string | null {
  if (locked) return EXPORT_BLOCKED_LOCKED;
  if (presentation) return EXPORT_BLOCKED_PRESENTATION;
  return null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Fecha legible en español: «26 de diciembre de 2026». */
export function exportDayLabel(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${date.getDate()} de ${EXPORT_MONTHS[date.getMonth()]} de ${date.getFullYear()}`;
}

/** Fecha de exportación: «26 de diciembre de 2026, 14:05». */
export function formatExportDate(now: Date): string {
  const day = now.getDate();
  const month = EXPORT_MONTHS[now.getMonth()];
  return `${day} de ${month} de ${now.getFullYear()}, ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Rótulo de cada tipo; los textos no llevan línea de multimedia. */
export const EXPORT_KIND_LABEL: Record<MessageKind, string> = {
  text: 'Mensaje',
  image: 'Foto',
  video: 'Vídeo',
  audio: 'Audio',
  voice: 'Nota de voz',
  document: 'Documento',
  sticker: 'Sticker',
  location: 'Ubicación',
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

/** Tipos con pie de foto o texto propio que se pinta con formato. */
const CAPTION_KINDS = new Set<MessageKind>([
  'image', 'video', 'audio', 'voice', 'document', 'sticker', 'ptv',
]);

/** Tipos que resumen su nombre o título en la propia línea de multimedia. */
const TITLE_LINE_KINDS = new Set<MessageKind>([
  'location', 'live_location', 'contact', 'poll', 'group_invite',
  'product', 'order', 'newsletter_invite', 'event',
]);

const DURATION_KINDS = new Set<MessageKind>(['video', 'audio', 'voice', 'ptv']);

function cleanText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function firstLine(value: string): string {
  const line = value.trim().split(/\r?\n/, 1)[0]?.trim() ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

function fileName(message: Message): string {
  return cleanText(message.media?.file_name);
}

/** Línea de multimedia sin imagen: tipo y nombre, nunca descarga nada. */
export function exportMediaLine(message: Message): string | null {
  if (message.kind === 'text' || message.kind === 'system') return null;
  if (message.kind === 'deleted') return 'Mensaje eliminado';
  if (message.kind === 'unsupported') {
    return message.view_once ? 'Mensaje para ver una sola vez' : 'Ábrelo en tu teléfono para verlo';
  }
  const label = EXPORT_KIND_LABEL[message.kind] ?? 'Mensaje';
  let name = fileName(message);
  if (!name && DURATION_KINDS.has(message.kind)) {
    const duration = Math.max(0, Number(message.media?.duration_s) || 0);
    if (duration > 0) name = formatDuration(duration);
  }
  if (!name && TITLE_LINE_KINDS.has(message.kind)) {
    const rich = richSummary(message);
    const source = rich || cleanText(message.caption) || cleanText(message.text);
    if (source) name = firstLine(source);
  }
  return name ? `${label} · ${name}` : label;
}

function exportQuote(message: Message): ExportQuote | null {
  const quoted = message.quoted;
  if (!quoted) return null;
  const sender = cleanText(quoted.sender_name) || 'Mensaje';
  const text = quoted.available === false
    ? 'Mensaje no disponible'
    : cleanText(quoted.preview) || 'Mensaje sin texto';
  return { sender, text };
}

function exportReactions(message: Message): ExportReaction[] {
  return message.reactions
    .filter((reaction) => typeof reaction?.emoji === 'string' && reaction.emoji && reaction.count > 0)
    .map((reaction) => ({ emoji: reaction.emoji, count: reaction.count }));
}

function exportLink(message: Message): ExportLink | null {
  const link = message.link;
  if (message.kind !== 'text' || !link) return null;
  const title = cleanText(link.title);
  const domain = cleanText(link.domain);
  if (!title && !domain) return null;
  return {
    title,
    description: cleanText(link.description) || null,
    domain,
  };
}

export function isLongExportText(text: string | null, caption: string | null): boolean {
  const parts = [text, caption].filter((part): part is string => Boolean(part));
  const lines = parts.reduce((total, part) => total + part.split('\n').length, 0);
  const chars = (text?.length ?? 0) + (caption?.length ?? 0);
  return chars > EXPORT_LONG_TEXT_LIMIT || lines > EXPORT_LONG_LINE_LIMIT;
}

export interface BuildExportOptions {
  chatName: string;
  now: Date;
  /** Fotos locales ya disponibles (id del mensaje → url y origen); nunca se descargan aquí. */
  photos?: ReadonlyMap<string, ExportPhotoInput>;
}

/** Construye el documento completo a partir de la selección, en orden cronológico. */
export function buildExportDocument(
  messages: readonly Message[],
  options: BuildExportOptions,
): ExportDocument {
  // Los mensajes para ver una sola vez nunca se incluyen en la exportación.
  const ordered = sortMessages(messages.filter((message) => !message.view_once));
  const days: ExportDay[] = [];
  for (const message of ordered) {
    const key = dayKey(message.timestamp);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: exportDayLabel(message.timestamp), entries: [] };
      days.push(day);
    }
    day.entries.push(buildEntry(message, options.photos));
  }
  const chatName = cleanText(options.chatName) || 'Chat';
  return {
    chatName,
    exportedAt: formatExportDate(options.now),
    days,
    count: ordered.length,
  };
}

function buildEntry(message: Message, photos?: ReadonlyMap<string, ExportPhotoInput>): ExportEntry {
  const isText = message.kind === 'text' || message.kind === 'system';
  const text = isText ? (message.text && message.text.trim() ? message.text : null) : null;
  const rawCaption = !isText && CAPTION_KINDS.has(message.kind) ? cleanText(message.caption) : '';
  const caption = rawCaption || null;
  const resolved = message.kind === 'image' ? photos?.get(message.id) : undefined;
  const photo = resolved?.url
    ? { url: resolved.url, alt: caption ?? (fileName(message) || 'Foto'), source: resolved.source }
    : null;
  const mediaLine = isText || photo ? null : exportMediaLine(message);
  const source = text ?? caption ?? '';
  return {
    id: message.id,
    author: message.from_me ? 'Tú' : authorName(message),
    clock: formatClock(message.timestamp),
    text,
    caption,
    direction: textDirection(source),
    quoted: exportQuote(message),
    edited: Boolean(message.edited) && message.kind !== 'deleted',
    forwarded: forwardedLabel(message.forwarded) || null,
    reactions: exportReactions(message),
    photo,
    mediaLine,
    link: exportLink(message),
    long: isLongExportText(text, caption),
  };
}
