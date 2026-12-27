import { statusEscapeAction } from './status-logic';

export interface StatusKeyOptions {
  event: KeyboardEvent;
  composerOpen: boolean;
  viewerActive: boolean;
  chatOrigin: boolean;
  onReturn: () => void;
  onAdvance: (delta: number) => void;
  onTogglePause: () => void;
}

/** Teclado del visor de Estados: Esc primero suelta la respuesta y después vuelve al chat. */
export function handleStatusKey(options: StatusKeyOptions): void {
  const { event, composerOpen, viewerActive, chatOrigin } = options;
  if (composerOpen || !viewerActive) return;
  const view = document.getElementById('status-view');
  if (!view || view.hidden) return;
  const target = event.target as HTMLElement | null;
  const editing = Boolean(
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable),
  );
  if (event.key === 'Escape') {
    const action = statusEscapeAction(chatOrigin, editing);
    if (action === 'blur') {
      event.preventDefault();
      target?.blur();
      return;
    }
    if (action === 'return') {
      event.preventDefault();
      options.onReturn();
      return;
    }
  }
  if (editing) return;
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    options.onAdvance(1);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    options.onAdvance(-1);
  } else if (event.key === ' ') {
    event.preventDefault();
    options.onTogglePause();
  }
}
