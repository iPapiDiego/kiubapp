import {
  getNotificationPreferences,
  getNotificationStatus,
  onNotificationPermission,
  openNotificationSettings,
  sendTestNotification,
  setNotificationPreferences,
  setNotificationReadReceipts,
} from '../lib/tauri/notifications';
import { subscribeReadReceipts } from './receipts-preference';
import { permissionView } from './notification-status';
import type { LockStatus, NotificationPreferences } from '../types';
import type { NotificationKind } from '../types/notifications';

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

/** Muestra el permiso real y conecta el botón de prueba y el de Ajustes del Sistema. */
function setupPermissionRow(): () => void {
  const label = get<HTMLElement>('notifications-permission');
  const settings = get<HTMLButtonElement>('notifications-system-settings');
  const test = get<HTMLButtonElement>('notifications-test');
  const refresh = (): void => {
    void getNotificationStatus()
      .then((status) => {
        const view = permissionView(status.permission);
        label.textContent = status.error ?? view.label;
        settings.hidden = !view.showSystemSettings;
        test.disabled = !view.canTest;
      })
      .catch(() => {
        label.textContent = 'No se pudo consultar el permiso.';
        test.disabled = true;
      });
  };
  settings.addEventListener('click', () => {
    void openNotificationSettings().catch(() =>
      setNotificationMessage('No se pudieron abrir los Ajustes del Sistema.', true),
    );
  });
  test.addEventListener('click', () => {
    const kind = get<HTMLSelectElement>('notifications-test-kind').value as NotificationKind;
    void sendTestNotification(kind)
      .then(() => setNotificationMessage('Aviso de prueba enviado.'))
      .catch(() => setNotificationMessage('No se pudo enviar el aviso de prueba.', true))
      .finally(refresh);
  });
  // Al volver de Ajustes del Sistema el permiso puede haber cambiado.
  window.addEventListener('focus', refresh);
  void onNotificationPermission(refresh).catch(() => {});
  return refresh;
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
  void import('./notification-open')
    .then(({ setupNotificationOpen }) => setupNotificationOpen())
    .catch(() => {});
  const refreshPermission = setupPermissionRow();
  // Rust necesita saber si «Marcar como leído» desde un aviso envía el recibo.
  let receipts = true;
  const syncReceipts = (): void => void setNotificationReadReceipts(receipts).catch(() => {});
  const unsubscribe = subscribeReadReceipts((enabled) => {
    receipts = enabled;
    syncReceipts();
  });
  window.addEventListener('pagehide', unsubscribe, { once: true });
  const load = (): void => {
    refreshPermission();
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
    if (status?.locked) return;
    syncReceipts();
    load();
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
        refreshPermission();
      } catch {
        render(prefs);
        setNotificationMessage('No se pudo guardar la preferencia.', true);
      }
    });
  }
}
