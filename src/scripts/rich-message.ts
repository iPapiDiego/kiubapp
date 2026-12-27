/**
 * Texto útil de los mensajes nuevos para vistas previas, citas, exportación,
 * búsqueda local y copiar. Los mensajes antiguos sin datos conservan su etiqueta.
 */
import type { ContactCard as MessageContact, MessageLocation, MessagePoll } from '../types/rich';
import type { Message as WaMessage } from '../types/wa';
import { formatCoordinates } from './location-parse';

const PREVIEW_CHARS = 120;

function clip(value: string, max = PREVIEW_CHARS): string {
  const chars = Array.from(value.trim());
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('');
}

function firstLine(value: string): string {
  return value.split(/\r?\n/, 1)[0]?.trim() ?? '';
}

export function pollSummary(poll: MessagePoll | null | undefined): string {
  if (!poll) return '';
  return clip(poll.question);
}

export function locationSummary(location: MessageLocation | null | undefined): string {
  if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) return '';
  const name = (location.name ?? '').trim();
  const coords = formatCoordinates(location.latitude, location.longitude);
  return clip(name || coords);
}

export function contactsSummary(contacts: readonly MessageContact[] | null | undefined): string {
  if (!contacts || contacts.length === 0) return '';
  const names = contacts.map((card) => (card.name ?? '').trim()).filter(Boolean);
  if (names.length === 0) return '';
  return clip(names.length === 1 ? names[0]! : `${names[0]} y ${names.length - 1} más`);
}

export function contactCopyText(card: MessageContact): string {
  const lines: string[] = [];
  const name = (card.name ?? '').trim();
  if (name) lines.push(name);
  for (const phone of card.phones ?? []) {
    const number = (phone.number ?? '').trim();
    if (number) lines.push(number);
  }
  return lines.join('\n');
}

/**
 * Texto copiable de un mensaje nuevo. Si falta el dato (mensaje antiguo),
 * devuelve cadena vacía para no inventar contenido.
 */
export function richCopyText(message: WaMessage): string {
  if (message.kind === 'poll') return message.poll ? message.poll.question.trim() : '';
  if (message.kind === 'location') {
    const location = message.location;
    if (!location) return '';
    const parts = [
      (location.name ?? '').trim(),
      (location.address ?? '').trim(),
      formatCoordinates(location.latitude, location.longitude),
    ].filter(Boolean);
    return parts.join('\n');
  }
  if (message.kind === 'contact') {
    const cards = message.contacts ?? [];
    return cards.map(contactCopyText).filter(Boolean).join('\n\n');
  }
  return '';
}

/** Resumen corto para citas, reenvío, exportación y listas. */
export function richSummary(message: WaMessage): string {
  if (message.kind === 'poll' && message.poll) return pollSummary(message.poll);
  if (message.kind === 'location' && message.location) return locationSummary(message.location);
  if (message.kind === 'contact' && message.contacts?.length) return contactsSummary(message.contacts);
  return '';
}

/** ¿Tiene datos nuevos que pintar? Los antiguos (solo tipo) devuelven false. */
export function hasRichData(message: WaMessage): boolean {
  if (message.kind === 'poll') return Boolean(message.poll);
  if (message.kind === 'location') return Boolean(message.location);
  if (message.kind === 'contact') return Array.isArray(message.contacts) && message.contacts.length > 0;
  return false;
}

export function isRichBubbleMessage(message: WaMessage): boolean {
  if (message.kind === 'sticker') return message.media !== null;
  return hasRichData(message);
}

export { firstLine };

/** Recorta por caracteres completos (nunca parte un emoji) y quita espacios de fuera. */
export function clipChars(value: string, max: number): string {
  if (!Number.isFinite(max) || max <= 0) return '';
  const chars = Array.from((value ?? '').trim());
  return chars.slice(0, Math.floor(max)).join('');
}
