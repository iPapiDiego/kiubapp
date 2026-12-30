import { loadChatAvatar, subscribeChatAvatar } from './chat-avatar';

/** Pide la foto compartida solo cuando la fila virtual entra en la zona visible. */
export function observeNewChatAvatar(
  node: HTMLElement,
  jid: string,
  native: boolean,
  onphoto: (photo: string | null) => void,
  subscribe = subscribeChatAvatar,
  load = loadChatAvatar,
): () => void {
  if (!native) return () => {};
  let stop: (() => void) | null = null;
  let observer: IntersectionObserver | null = null;
  const start = (): void => {
    if (stop) return;
    observer?.disconnect();
    stop = subscribe(jid, onphoto);
    void load(jid);
  };
  if (typeof IntersectionObserver === 'undefined') start();
  else {
    observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) start();
    }, { root: node.closest('[data-new-chat-scroll]') });
    observer.observe(node);
  }
  return () => { observer?.disconnect(); stop?.(); };
}
