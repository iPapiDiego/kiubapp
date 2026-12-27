import { atConversationBottom } from './conversation-logic';

/**
 * Reintenta marcar como leído al recuperar el foco o al llegar al final del chat.
 * Con `root`, solo escucha y mide el registro de mensajes de ese panel.
 */
export function watchPendingRead(
  pending: () => boolean,
  mark: () => void,
  root?: ParentNode | null,
): () => void {
  const log = (): Element | null => root
    ? root.querySelector('[role="log"]')
    : document.querySelector('#conversation-slot [role="log"]');
  const onFocus = (): void => {
    if (pending()) mark();
  };
  const onScroll = (event: Event): void => {
    if (!pending()) return;
    const target = event.target;
    if (!target || target !== log()) return;
    if (atConversationBottom(root)) mark();
  };
  const scroller: EventTarget = root && typeof (root as Partial<EventTarget>).addEventListener === 'function'
    ? root as EventTarget
    : document;
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onFocus);
  scroller.addEventListener('scroll', onScroll, true);
  return () => {
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onFocus);
    scroller.removeEventListener('scroll', onScroll, true);
  };
}
