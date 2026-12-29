import type { Message } from '../types/wa';
import { SYSTEM_FALLBACK_LABEL, WAITING_PREVIEW_TEXT } from './message-kinds';
import { richSummary } from './rich-message';

export type MediaFilter = 'all' | 'image' | 'video' | 'audio' | 'document' | 'link';

export interface MediaCounts {
  image: number;
  video: number;
  audio: number;
  document: number;
  link: number;
}

const URL_PATTERN = /(?:https?:\/\/|www\.)\S+/i;

export function countLabel(
  count: number,
  singular: string,
  plural: string,
  partial = false,
): string {
  const word = count === 1 ? singular : plural;
  return `${count}${partial ? '+' : ''} ${word}`;
}

export function isLinkMessage(message: Message): boolean {
  return message.kind === 'text' && URL_PATTERN.test(message.text ?? '');
}

/** Categoría visible de un mensaje dentro de Galería. */
export function messageCategory(message: Message): MediaFilter | null {
  if (message.kind === 'image' || message.kind === 'sticker') return 'image';
  if (message.kind === 'video') return 'video';
  if (message.kind === 'audio' || message.kind === 'voice') return 'audio';
  if (message.kind === 'document') return 'document';
  if (isLinkMessage(message)) return 'link';
  return null;
}

export function mediaCounts(messages: readonly Message[]): MediaCounts {
  const counts: MediaCounts = { image: 0, video: 0, audio: 0, document: 0, link: 0 };
  for (const message of messages) {
    const category = messageCategory(message);
    if (category && category !== 'all') counts[category] += 1;
  }
  return counts;
}

/** Resumen legible por tipo: «12 fotos · 2 documentos»; con parcial añade «+» a cada contador. */
export function mediaBreakdown(messages: readonly Message[], partial = false): string {
  const counts = mediaCounts(messages);
  const parts: string[] = [];
  if (counts.image) parts.push(countLabel(counts.image, 'foto', 'fotos', partial));
  if (counts.video) parts.push(countLabel(counts.video, 'vídeo', 'vídeos', partial));
  if (counts.audio) parts.push(countLabel(counts.audio, 'audio', 'audios', partial));
  if (counts.document) parts.push(countLabel(counts.document, 'documento', 'documentos', partial));
  if (counts.link) parts.push(countLabel(counts.link, 'enlace', 'enlaces', partial));
  return parts.join(' · ');
}

export function formatGroupMeta(messages: readonly Message[], partial = false): string {
  const counts = mediaCounts(messages);
  const onlyPhotos =
    counts.image > 0 &&
    counts.video === 0 &&
    counts.audio === 0 &&
    counts.document === 0 &&
    counts.link === 0;
  if (onlyPhotos) return `${countLabel(counts.image, 'foto', 'fotos', partial)} HD`;
  return mediaBreakdown(messages, partial);
}

const SHORT_MONTHS = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

/** Hora de tarjetas: «Hoy · 14:30», «Ayer · 18:15» o «18 dic · 12:18». */
export function formatMediaTime(timestamp: number, nowSeconds: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const startOfDay = (value: Date): number =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const time = `${hours}:${minutes}`;
  if (dayDiff <= 0) return `Hoy · ${time}`;
  if (dayDiff === 1) return `Ayer · ${time}`;
  const day = date.getDate();
  const month = SHORT_MONTHS[date.getMonth()];
  if (date.getFullYear() !== now.getFullYear()) {
    return `${day} ${month} ${date.getFullYear()} · ${time}`;
  }
  return `${day} ${month} · ${time}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1_048_576) {
    const value = bytes / 1_048_576;
    const text = value >= 10 ? String(Math.round(value)) : value.toFixed(1).replace('.', ',');
    return `${text} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function fileExtension(message: Message): string {
  const name = message.media?.file_name ?? '';
  const match = /\.([a-z0-9]+)$/i.exec(name);
  if (match?.[1]) return match[1].toUpperCase();
  const mime = message.media?.mime ?? '';
  const subtype = mime.split('/')[1]?.split(/[;+]/)[0];
  return subtype ? subtype.toUpperCase() : 'ARCHIVO';
}

export function messagePreviewText(message: Message): string {
  if (message.caption) return message.caption;
  if (message.text) return message.text;
  const rich = richSummary(message);
  if (rich) return rich;
  if (message.media?.file_name) return message.media.file_name;
  if (message.kind === 'image') return 'Foto';
  if (message.kind === 'video') return 'Vídeo';
  if (message.kind === 'audio' || message.kind === 'voice') return 'Audio';
  if (message.kind === 'waiting') return WAITING_PREVIEW_TEXT;
  if (message.kind === 'system') return SYSTEM_FALLBACK_LABEL;
  return 'Archivo';
}
