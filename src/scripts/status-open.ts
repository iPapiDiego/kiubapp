import { captureStatusOrigin, type StatusOriginRect } from './status-transition';

/** Apertura de estados desde una foto de chat o cabecera, con vuelta al mismo chat. */
export interface StatusOpenRequest {
  jid: string;
  returnSection: string;
  origin: StatusOriginRect | null;
  token: number;
}

type Listener = (request: StatusOpenRequest | null) => void;

let active: StatusOpenRequest | null = null;
let fresh = false;
let token = 0;
let lastSection = 'chats';
let wired = false;
const listeners = new Set<Listener>();

function currentChatSection(): string {
  if (typeof document !== 'undefined') {
    const channels = document.querySelector<HTMLElement>('#channels-pane');
    const communities = document.querySelector<HTMLElement>('#communities-pane');
    const chats = document.querySelector<HTMLElement>('#chats-pane');
    if (channels && !channels.hidden) return 'channels';
    if (communities && !communities.hidden) return 'communities';
    if (chats && !chats.hidden) return 'chats';
  }
  return lastSection;
}

function notify(): void {
  for (const listener of [...listeners]) listener(active);
}

function clearChatOrigin(): void {
  if (!active) return;
  active = null;
  fresh = false;
  notify();
}

function ensureWindow(): void {
  if (wired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return;
  }
  wired = true;
  window.addEventListener('shell-view-changed', (event) => {
    const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
    if (!detail || typeof detail.section !== 'string') return;
    if (detail.section === 'status') {
      // La primera entrada tras abrir desde un chat conserva esa persona; una entrada
      // normal a Estados (barra lateral o atajo) se comporta como siempre.
      if (fresh) {
        fresh = false;
        return;
      }
      clearChatOrigin();
      return;
    }
    lastSection = detail.section;
    fresh = false;
    clearChatOrigin();
  });
}

function dispatchNavigate(section: string, keepPanel = false): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section, keepPanel } }));
}

/** Abre el estado de una persona desde su foto y recuerda el chat al que volver. */
export function openStatusFromChat(
  jid: string,
  origin?: Element | StatusOriginRect | null,
  returnSection?: string,
): void {
  if (!jid) return;
  ensureWindow();
  const section = returnSection ?? currentChatSection();
  const rect = origin && 'getBoundingClientRect' in origin
    ? captureStatusOrigin(origin as Element)
    : (origin ?? null);
  active = { jid, returnSection: section, origin: rect, token: ++token };
  fresh = true;
  notify();
  dispatchNavigate('status');
}

/** El usuario eligió otra persona en la lista: deja de estar ligado al chat de origen. */
export function clearStatusChatOrigin(): void {
  clearChatOrigin();
}

/** Vuelve al mismo chat (o sección de chats) conservando borrador, posición y panel. */
export function leaveStatusForChat(): void {
  const request = active;
  active = null;
  fresh = false;
  notify();
  if (!request) return;
  dispatchNavigate(request.returnSection || 'chats', true);
}

export function currentStatusChatOrigin(): StatusOpenRequest | null {
  return active;
}

export function subscribeStatusChatOrigin(listener: Listener): () => void {
  ensureWindow();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  ensureWindow();
}
