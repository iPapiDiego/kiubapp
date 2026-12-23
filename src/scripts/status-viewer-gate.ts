import type { StatusViewerGate } from './status-logic';

/** Lee del DOM si el visor de Estados está a la vista y la app desbloqueada. */
export function readStatusViewerGate(): StatusViewerGate {
  const view = document.getElementById('status-view');
  const area = document.getElementById('shell-content-area');
  return {
    sectionVisible: Boolean(view && !view.hidden && (!area || !area.hidden)),
    windowVisible: document.visibilityState === 'visible',
    windowFocused: document.hasFocus(),
    appLocked: document.documentElement.dataset.locked !== 'false',
  };
}

/** Observa sección, visibilidad, foco y bloqueo; devuelve la limpieza. */
export function observeStatusViewerGate(onChange: (gate: StatusViewerGate) => void): () => void {
  const refresh = (): void => onChange(readStatusViewerGate());
  const view = document.getElementById('status-view');
  const area = document.getElementById('shell-content-area');
  const observer = new MutationObserver(refresh);
  if (view) observer.observe(view, { attributes: true, attributeFilter: ['hidden'] });
  if (area) observer.observe(area, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-locked', 'data-wa-state'],
  });
  window.addEventListener('focus', refresh);
  window.addEventListener('blur', refresh);
  window.addEventListener('shell-lock-changed', refresh);
  window.addEventListener('wa-state-change', refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
  return () => {
    observer.disconnect();
    window.removeEventListener('focus', refresh);
    window.removeEventListener('blur', refresh);
    window.removeEventListener('shell-lock-changed', refresh);
    window.removeEventListener('wa-state-change', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
