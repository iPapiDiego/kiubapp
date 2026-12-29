import type { IconName } from '../lib/icons';
import type { ChatLast, MessageKind } from '../types/wa';
import { formatDuration } from './conversation-logic';
import { WAITING_PREVIEW_TEXT } from './message-kinds';
import { quotedTypeMeta } from './quoted-logic';

export interface ChatPreview {
  icon: IconName | null;
  text: string;
}

/** Etiquetas sin emoji que genera el sidecar (store.KindLabel) por tipo multimedia. */
const APP_LABELS: Partial<Record<MessageKind, readonly string[]>> = {
  waiting: [WAITING_PREVIEW_TEXT],
  image: ['Foto'],
  video: ['Video', 'Vídeo'],
  audio: ['Audio'],
  voice: ['Nota de voz'],
  document: ['Documento'],
  sticker: ['Sticker'],
  location: ['Ubicación'],
  live_location: ['Ubicación en vivo'],
  contact: ['Contacto'],
  poll: ['Encuesta'],
  group_invite: ['Invitación a grupo'],
  ptv: ['Videomensaje'],
  product: ['Producto'],
  order: ['Pedido'],
  newsletter_invite: ['Invitación a canal'],
  event: ['Evento'],
};

const APP_EMOJIS: Partial<Record<MessageKind, readonly string[]>> = {
  image: ['📷'],
  video: ['📹', '🎥'],
  audio: ['🎵', '🎤'],
  voice: ['🎤', '🎵'],
  document: ['📄'],
};

const DURATION_SUFFIX = /\s*\((\d+:\d{2})\)\s*$/;

function generatedLabel(kind: MessageKind, preview: string): {
  matched: boolean;
  duration: string;
} {
  const meta = quotedTypeMeta(kind);
  if (!meta) return { matched: false, duration: '' };
  const durationMatch = preview.match(DURATION_SUFFIX);
  const base = (durationMatch ? preview.slice(0, durationMatch.index) : preview).trim();
  const duration = durationMatch?.[1] ?? '';
  const allowed = new Set(APP_LABELS[kind] ?? [meta.label]);
  let withoutEmoji = base;
  for (const emoji of APP_EMOJIS[kind] ?? []) {
    if (base.startsWith(emoji)) {
      withoutEmoji = base.slice(emoji.length).trim();
      break;
    }
  }
  return { matched: allowed.has(withoutEmoji), duration };
}

/**
 * Vista previa de la lista: icono local según `last.kind` y texto sin la
 * etiqueta que genera la app. Un emoji escrito por la persona se conserva,
 * y solo se quita la etiqueta cuando el tipo es multimedia y coincide exacta.
 */
export function chatPreview(last: ChatLast | null | undefined): ChatPreview {
  if (!last) return { icon: null, text: 'Sin mensajes' };
  if (last.kind === 'waiting') return { icon: 'schedule', text: WAITING_PREVIEW_TEXT };
  const preview = last.preview ?? '';
  const meta = quotedTypeMeta(last.kind as MessageKind);
  if (!meta || !last.kind) return { icon: null, text: preview };
  const { matched, duration } = generatedLabel(last.kind, preview);
  if (!matched) return { icon: meta.icon, text: preview };
  const seconds = typeof last.duration_s === 'number' && last.duration_s > 0
    ? formatDuration(last.duration_s)
    : duration;
  const suffix = seconds ? ` (${seconds})` : '';
  return { icon: meta.icon, text: `${meta.label}${suffix}` };
}
