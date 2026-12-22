import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { NotificationPreferences, NotificationStatus } from '../../types/notifications';

/** Preferencias de notificaciones del shell local desbloqueado. */
export const getNotificationPreferences = (): Promise<NotificationPreferences> =>
  invoke('get_notification_preferences');
export const setNotificationPreferences = (
  prefs: NotificationPreferences,
): Promise<NotificationPreferences> => invoke('set_notification_preferences', { prefs });
/** Informa del chat abierto para evitar avisos con la ventana enfocada. */
export const waSetActiveChat = (chatJid: string | null): Promise<void> =>
  invoke('wa_set_active_chat', { chatJid });

/** Permiso del sistema y último error de entrega. */
export const getNotificationStatus = (): Promise<NotificationStatus> =>
  invoke('get_notification_status');
export const sendTestNotification = (): Promise<void> => invoke('send_test_notification');
export const openNotificationSettings = (): Promise<void> => invoke('open_notification_settings');
/** Chat del aviso pulsado, una sola vez; `null` si no hay o la app está bloqueada. */
export const takeNotificationChat = (): Promise<string | null> => invoke('take_notification_chat');
export const onNotificationClick = (handler: () => void): Promise<UnlistenFn> =>
  listen('notification://open', handler);
export const onNotificationPermission = (handler: () => void): Promise<UnlistenFn> =>
  listen('notification://permission', handler);
