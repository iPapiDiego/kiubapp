import { invoke } from '@tauri-apps/api/core';
import type { NotificationPreferences } from '../../types/notifications';

/** Preferencias de notificaciones del shell local desbloqueado. */
export const getNotificationPreferences = (): Promise<NotificationPreferences> =>
  invoke('get_notification_preferences');
export const setNotificationPreferences = (
  prefs: NotificationPreferences,
): Promise<NotificationPreferences> => invoke('set_notification_preferences', { prefs });
/** Informa del chat abierto para evitar avisos con la ventana enfocada. */
export const waSetActiveChat = (chatJid: string | null): Promise<void> =>
  invoke('wa_set_active_chat', { chatJid });
