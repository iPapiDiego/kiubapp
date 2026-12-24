import { atConversationBottom } from './conversation-logic';

/** Reintenta marcar como leído al recuperar el foco o al llegar al final del chat. */
export function watchPendingRead(pending: () => boolean, mark: () => void): () => void {
  const onFocus = (): void => {
    if (pending()) mark();
  };
  const onScroll = (event: Event): void => {
    if (!pending()) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches('#conversation-slot [role="log"]')) {
      return;
    }
    if (atConversationBottom()) mark();
  };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onFocus);
  document.addEventListener('scroll', onScroll, true);
  return () => {
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onFocus);
    document.removeEventListener('scroll', onScroll, true);
  };
}
