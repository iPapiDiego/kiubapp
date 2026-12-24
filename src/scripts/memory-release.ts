import { isAccountResetState } from './account-reset';
import { onSaverChange } from './background-saver';

/** Avisa al bloquear, al cerrar sesión y al entrar en ahorro, para soltar datos de personas. */
export function onMemoryRelease(release: () => void): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) release();
  });
  window.addEventListener('wa-state-change', (event) => {
    if (isAccountResetState((event as CustomEvent<{ state?: unknown }>).detail?.state)) release();
  });
  onSaverChange((saving) => { if (saving) release(); });
}
