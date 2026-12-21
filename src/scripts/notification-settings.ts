import { getNotificationPreferences, setNotificationPreferences } from '../lib/tauri/notifications';
import type { LockStatus, NotificationPreferences } from '../types';

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: false,
  showContent: false,
  sound: true,
};

export type NotificationToggleKey = keyof NotificationPreferences;

/** Devuelve una copia de las preferencias con un interruptor actualizado. */
export function toggleNotificationPreference(
  current: NotificationPreferences,
  key: NotificationToggleKey,
  value: boolean,
): NotificationPreferences {
  return { ...current, [key]: value };
}

const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const switches: Array<[NotificationToggleKey, string]> = [
  ['enabled', 'notifications-toggle'],
  ['showContent', 'notifications-content'],
  ['sound', 'notifications-sound'],
];

function render(prefs: NotificationPreferences): void {
  for (const [key, id] of switches) {
    const control = document.getElementById(id);
    if (control) control.setAttribute('aria-checked', String(prefs[key]));
  }
}

/** Muestra un aviso neutro o de error en el pie de Notificaciones. */
function setNotificationMessage(text: string, isError = false): void {
  const message = document.getElementById('notifications-message');
  if (!message) return;
  message.textContent = text;
  message.classList.toggle('text-error', isError);
  message.classList.toggle('text-on-surface-variant', !isError);
}

/** Conecta los interruptores de Ajustes > Notificaciones con Rust. */
export function setupNotificationSettings(native: boolean): void {
  let prefs = { ...DEFAULT_NOTIFICATION_PREFERENCES };
  render(prefs);
  if (!native) {
    for (const [, id] of switches) {
      const control = get<HTMLButtonElement>(id);
      control.disabled = true;
    }
    setNotificationMessage('Disponible en la aplicación de escritorio.');
    return;
  }
  const load = (): void => {
    void getNotificationPreferences()
      .then((loaded) => {
        prefs = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...loaded };
        render(prefs);
        setNotificationMessage('');
      })
      .catch(() => {
        setNotificationMessage('No se pudieron cargar las preferencias.', true);
      });
  };
  const onLock = (event: Event): void => {
    const status = (event as CustomEvent<LockStatus>).detail;
    if (!status?.locked) load();
  };
  window.addEventListener('shell-lock-changed', onLock);
  window.addEventListener('pagehide', () => window.removeEventListener('shell-lock-changed', onLock), {
    once: true,
  });
  load();
  for (const [key, id] of switches) {
    const control = get<HTMLButtonElement>(id);
    control.addEventListener('click', async () => {
      const next = toggleNotificationPreference(
        prefs,
        key,
        control.getAttribute('aria-checked') !== 'true',
      );
      render(next);
      setNotificationMessage('');
      try {
        const saved = await setNotificationPreferences(next);
        prefs = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...saved };
        render(prefs);
      } catch {
        render(prefs);
        setNotificationMessage('No se pudo guardar la preferencia.', true);
      }
    });
  }
}
