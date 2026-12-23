/** Aviso compartido para abrir la sección Multimedia filtrada por un chat. */
export const GALLERY_CHAT_EVENT = 'gallery-open-chat';

export interface GalleryChatTarget {
  chatJid: string;
}

let pendingChatJid: string | null = null;

/**
 * Pide abrir Galería filtrada al chat indicado. La vista de Galería escucha
 * `GALLERY_CHAT_EVENT` o consume el objetivo pendiente al suscribirse.
 */
export function openChatMedia(chatJid: string): void {
  if (!chatJid) return;
  pendingChatJid = chatJid;
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(
    new CustomEvent<GalleryChatTarget>(GALLERY_CHAT_EVENT, { detail: { chatJid } }),
  );
  window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section: 'media' } }));
}

/** Objetivo pendiente si la Galería aún no estaba escuchando. */
export function consumePendingGalleryChat(): string | null {
  const value = pendingChatJid;
  pendingChatJid = null;
  return value;
}

/**
 * Suscribe la Galería al filtro por chat. Si había una petición previa a la
 * suscripción, la entrega una sola vez y limpia el pendiente.
 */
export function onGalleryChatTarget(listener: (chatJid: string) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (event: Event): void => {
    const detail = (event as CustomEvent<GalleryChatTarget | string>).detail;
    const chatJid = typeof detail === 'string' ? detail : detail?.chatJid;
    if (!chatJid) return;
    pendingChatJid = null;
    listener(chatJid);
  };
  window.addEventListener(GALLERY_CHAT_EVENT, handler);
  const pending = consumePendingGalleryChat();
  if (pending) listener(pending);
  return () => window.removeEventListener(GALLERY_CHAT_EVENT, handler);
}
