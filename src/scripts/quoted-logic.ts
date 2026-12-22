import type { IconName } from '../lib/icons';
import type { Message, MessageKind } from '../types/wa';

export interface QuotedTypeMeta {
  icon: IconName;
  label: string;
}

const TYPE_META: Partial<Record<MessageKind, QuotedTypeMeta>> = {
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
  const text = (message.caption ?? message.text ?? '').trim();
  return { type, text, thumbnail: hasQuotedThumbnail(message) };
}
