import type { IconName } from '../lib/icons';
import type { Message, MessageKind } from '../types/wa';
import { WAITING_PREVIEW_TEXT } from './message-kinds';
import { richSummary } from './rich-message';

export interface QuotedTypeMeta {
  icon: IconName;
  label: string;
}

const TYPE_META: Partial<Record<MessageKind, QuotedTypeMeta>> = {
  waiting: { icon: 'schedule', label: WAITING_PREVIEW_TEXT },
  image: { icon: 'photo', label: 'Foto' },
  video: { icon: 'movie', label: 'Vídeo' },
  audio: { icon: 'music_note', label: 'Audio' },
  voice: { icon: 'mic', label: 'Nota de voz' },
  document: { icon: 'description', label: 'Documento' },
  sticker: { icon: 'mood', label: 'Sticker' },
  location: { icon: 'location_on', label: 'Ubicación' },
  live_location: { icon: 'location_on', label: 'Ubicación en vivo' },
  contact: { icon: 'person', label: 'Contacto' },
  poll: { icon: 'data_object', label: 'Encuesta' },
  group_invite: { icon: 'groups', label: 'Invitación a grupo' },
  ptv: { icon: 'videocam', label: 'Videomensaje' },
  product: { icon: 'chat', label: 'Producto' },
  order: { icon: 'chat', label: 'Pedido' },
  newsletter_invite: { icon: 'campaign', label: 'Invitación a canal' },
  event: { icon: 'event', label: 'Evento' },
};

/** Icono y etiqueta del tipo citado; los textos y eliminados no llevan insignia. */
export function quotedTypeMeta(kind: MessageKind): QuotedTypeMeta | null {
  return TYPE_META[kind] ?? null;
}

/** La miniatura solo aplica a medios con imagen disponible en el almacén. */
export function hasQuotedThumbnail(message: Message): boolean {
  if (!message.media) return false;
  if (message.kind === 'image' || message.kind === 'video' || message.kind === 'sticker') return true;
  return message.kind === 'document' && message.media.has_thumb;
}

export interface QuotedPreviewContent {
  type: QuotedTypeMeta | null;
  text: string;
  thumbnail: boolean;
}

/** Contenido de la cita en el editor sin duplicar la etiqueta del tipo. */
export function quotedPreviewContent(
  message: Message | null | undefined,
  fallbackPreview: string,
): QuotedPreviewContent {
  if (!message) return { type: null, text: fallbackPreview, thumbnail: false };
  const type = quotedTypeMeta(message.kind);
  if (!type) return { type: null, text: fallbackPreview, thumbnail: false };
  const rich = richSummary(message);
  const text = rich || (message.caption ?? message.text ?? '').trim();
  return { type, text, thumbnail: hasQuotedThumbnail(message) };
}

/** Emojis que usaba la vista previa antigua (por tipo) antes de los iconos locales. */
const LEGACY_EMOJIS: Partial<Record<MessageKind, readonly string[]>> = {
  image: ['📷'],
  video: ['📹', '🎥'],
  audio: ['🎤', '🎵'],
  voice: ['🎤', '🎵'],
  document: ['📄'],
  location: ['📍'],
};

/** Etiquetas que generaba la app para medios sin texto; nunca son texto de la persona. */
const GENERATED_LABELS: Partial<Record<MessageKind, readonly string[]>> = {
  waiting: [WAITING_PREVIEW_TEXT],
  image: ['Foto'],
  video: ['Vídeo', 'Video'],
  audio: ['Audio'],
  voice: ['Nota de voz', 'Audio'],
  document: ['Documento'],
  sticker: ['Sticker'],
  location: ['Ubicación'],
  live_location: ['Ubicación en vivo'],
};

const DURATION_SUFFIX = /\s*\(\d+:\d{2}\)\s*$/;

/** Quita la etiqueta automática antigua solo si coincide exactamente con el tipo. */
function stripGeneratedLabel(kind: MessageKind, preview: string): string {
  const value = preview.trim();
  if (!value) return '';
  const base = value.replace(DURATION_SUFFIX, '').trim();
  const labels = GENERATED_LABELS[kind];
  if (!labels) return value;
  let rest = base;
  for (const emoji of LEGACY_EMOJIS[kind] ?? []) {
    if (rest.startsWith(emoji)) {
      rest = rest.slice(emoji.length).trim();
      break;
    }
  }
  return labels.includes(rest) ? '' : value;
}

type QuotedKind = MessageKind | null;

interface LegacyLabel {
  kind: QuotedKind;
  meta: QuotedTypeMeta;
  label: string;
}

const LEGACY_LABELS: LegacyLabel[] = [
  { kind: 'image', meta: TYPE_META.image!, label: '📷 Foto' },
  { kind: 'video', meta: TYPE_META.video!, label: '📹 Vídeo' },
  { kind: 'video', meta: TYPE_META.video!, label: '🎥 Vídeo' },
  { kind: 'video', meta: TYPE_META.video!, label: '📹 Video' },
  { kind: 'audio', meta: TYPE_META.audio!, label: '🎤 Audio' },
  { kind: 'document', meta: TYPE_META.document!, label: '📄 Documento' },
  { kind: 'location', meta: TYPE_META.location!, label: '📍 Ubicación' },
];

/** Reconoce la etiqueta con emoji de datos antiguos y la convierte en tipo + texto. */
function legacyLabel(preview: string): { type: QuotedTypeMeta | null; text: string } {
  const value = preview.trim();
  const match = LEGACY_LABELS.find((item) => value === item.label);
  if (match) return { type: match.meta, text: '' };
  return { type: null, text: value };
}

export interface QuotedBubbleContent {
  type: QuotedTypeMeta | null;
  text: string;
  thumbnail: boolean;
  unavailable: boolean;
}

export const QUOTED_UNAVAILABLE_TEXT = 'Mensaje no disponible';

type QuotedSummary = NonNullable<Message['quoted']>;

/**
 * Contenido de la cita dentro de la burbuja. Tolera datos antiguos sin `kind`,
 * `has_thumb` ni `available`; nunca devuelve una cita vacía.
 */
export function quotedBubbleContent(quoted: QuotedSummary | null | undefined): QuotedBubbleContent {
  if (!quoted) return { type: null, text: QUOTED_UNAVAILABLE_TEXT, thumbnail: false, unavailable: true };
  if (quoted.available === false) {
    return { type: null, text: QUOTED_UNAVAILABLE_TEXT, thumbnail: false, unavailable: true };
  }
  const rawPreview = (quoted.preview ?? '').trim();
  const thumbs = quoted.has_thumb === true;
  if (quoted.kind) {
    const type = quotedTypeMeta(quoted.kind);
    const text = type ? stripGeneratedLabel(quoted.kind, rawPreview) : rawPreview;
    if (type) return { type, text, thumbnail: thumbs, unavailable: false };
    if (text) return { type: null, text, thumbnail: thumbs, unavailable: false };
    if (quoted.kind === 'deleted') {
      return { type: null, text: 'Mensaje eliminado', thumbnail: false, unavailable: false };
    }
    if (thumbs) return { type: null, text: '', thumbnail: true, unavailable: false };
    return { type: null, text: QUOTED_UNAVAILABLE_TEXT, thumbnail: false, unavailable: true };
  }
  const legacy = legacyLabel(rawPreview);
  if (legacy.type) {
    return { type: legacy.type, text: legacy.text, thumbnail: thumbs, unavailable: false };
  }
  if (legacy.text) return { type: null, text: legacy.text, thumbnail: thumbs, unavailable: false };
  if (thumbs) return { type: null, text: '', thumbnail: true, unavailable: false };
  return { type: null, text: QUOTED_UNAVAILABLE_TEXT, thumbnail: false, unavailable: true };
}
