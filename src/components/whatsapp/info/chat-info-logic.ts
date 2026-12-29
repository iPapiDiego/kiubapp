import type { ChatInfo, ChatKind, Message } from '../../../types/wa';
import { SYSTEM_FALLBACK_LABEL, WAITING_PREVIEW_TEXT } from '../../../scripts/message-kinds';

export const MEDIA_TILES = 3;

/** Teléfono o número de miembros; null si el dato no está disponible. */
export function infoSubtitle(info: ChatInfo | null): string | null {
  if (!info) return null;
  if (info.kind === 'group' || info.kind === 'channel') {
    const count = info.member_count;
    if (count === null) return null;
    return count === 1 ? '1 miembro' : `${count} miembros`;
  }
  return info.phone_formatted || null;
}

/** Archivos que no caben en las miniaturas; 0 oculta la casilla "+N". */
export function remainingMedia(total: number, shown: number): number {
  return Math.max(0, total - Math.min(shown, MEDIA_TILES));
}

export function isEncrypted(kind: ChatKind): boolean {
  return kind === 'direct' || kind === 'group';
}

export function starredPreview(message: Message): string {
  const labels: Partial<Record<Message['kind'], string>> = {
    image: 'Foto', video: 'Video', audio: 'Audio', voice: 'Nota de voz', document: 'Documento', sticker: 'Sticker',
    waiting: WAITING_PREVIEW_TEXT, system: SYSTEM_FALLBACK_LABEL,
  };
  return message.text || message.caption || labels[message.kind] || 'Mensaje';
}
