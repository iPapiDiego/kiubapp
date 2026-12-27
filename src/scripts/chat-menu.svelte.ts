import type { Chat } from '../types/wa';
import { captureStatusOrigin, type StatusOriginRect } from './status-transition';

export interface ChatMenuTarget {
  chat: Chat;
  x: number;
  y: number;
  /** El clic derecho cayó sobre una foto de perfil que existe. */
  photo: boolean;
  /** Rectángulo de la foto para la transición al abrir su estado. */
  origin?: StatusOriginRect | null;
  /** Fila a la que devolver el foco al cerrar el menú abierto con teclado. */
  returnFocus?: HTMLElement | null;
  onopen: () => void;
}

let target = $state<ChatMenuTarget | null>(null);

/** Menú de chat compartido por todas las listas; lo pinta un único ChatMenuHost. */
export const chatMenu = {
  get target() { return target; },
};

export function openChatMenu(next: ChatMenuTarget): void {
  target = next;
}

export function closeChatMenu(): void {
  target = null;
}

/** Ancla y foco de retorno a partir del evento sobre una fila (ratón o teclado). */
export function openChatMenuFromRow(event: MouseEvent, chat: Chat, onopen: () => void): void {
  event.preventDefault();
  const row = event.currentTarget as HTMLElement;
  const rect = row.getBoundingClientRect();
  const keyboard = event.clientX === 0 && event.clientY === 0;
  const list = row.closest<HTMLElement>('[role="listbox"]');
  if (list) list.focus({ preventScroll: true });
  // Fuera de una lista (Comunidades) no se devuelve el foco a una fila abierta con ratón.
  else if (!keyboard) row.blur();
  const photo = event.target instanceof Element
    && event.target.closest('[data-avatar="photo"]') !== null;
  const avatar = row.querySelector<HTMLElement>('[data-avatar]');
  const option = row.matches('[role="option"]')
    ? row
    : row.querySelector<HTMLElement>('[role="option"]');
  openChatMenu({
    chat,
    photo,
    origin: captureStatusOrigin(avatar),
    returnFocus: keyboard ? option : null,
    x: keyboard ? rect.left + 48 : event.clientX,
    y: keyboard ? rect.bottom - 8 : event.clientY,
    onopen,
  });
}
