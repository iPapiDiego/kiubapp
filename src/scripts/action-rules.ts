import type { Message } from '../types/wa';

/** 15 minutos, como la app oficial. Rust y el sidecar lo vuelven a comprobar. */
export const EDIT_WINDOW_S = 15 * 60;
/** «Eliminar para todos»: unos dos días; whatsmeow no lo define. */
export const REVOKE_WINDOW_S = 48 * 60 * 60;

const delivered = (message: Message): boolean =>
  !message.from_me || (message.status !== 'pending' && message.status !== 'failed');
const real = (message: Message): boolean =>
  message.kind !== 'deleted' && message.kind !== 'waiting' && message.kind !== 'system';
const within = (message: Message, seconds: number, now: number): boolean => now - message.timestamp < seconds;

/** El texto que se puede editar: el mensaje, o el pie de una foto o vídeo. */
export function editableText(message: Message): string {
  if (message.kind === 'text') return message.text ?? '';
  return message.kind === 'image' || message.kind === 'video' ? message.caption ?? '' : '';
}

export function canEdit(message: Message, now: number): boolean {
  return message.from_me && !message.view_once && delivered(message) && within(message, EDIT_WINDOW_S, now)
    && editableText(message) !== '';
}

export function canDeleteForEveryone(message: Message, admin: boolean, now: number): boolean {
  if (!real(message) || !delivered(message) || !within(message, REVOKE_WINDOW_S, now)) return false;
  return message.from_me || (admin && message.chat_jid.endsWith('@g.us'));
}

/** Solo se espera a que termine un envío en curso. */
export const canDeleteForMe = (message: Message): boolean => message.status !== 'pending';

export const canPinMessage = (message: Message): boolean => real(message) && delivered(message);

/** Borrado llegado del sidecar: «para mí» quita la fila; «para todos» la deja marcada. */
export function applyDeletion(messages: readonly Message[], id: string, removed: boolean | undefined): Message[] {
  if (removed) return messages.filter((message) => message.id !== id);
  return messages.map((message) => message.id === id
    ? { ...message, kind: 'deleted', text: null, caption: null, media: null, link: null, quoted: null }
    : message);
}

export const canShowInfo = (message: Message): boolean => message.from_me && real(message) && delivered(message);
