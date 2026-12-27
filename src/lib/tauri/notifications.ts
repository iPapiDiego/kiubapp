import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  NotificationDetailsInput,
  NotificationDetailsView,
  NotificationKind,
  NotificationPreferences,
  NotificationStatus,
  SetActiveChatArgs,
  SoundChoice,
} from '../../types/notifications';

/** Preferencias de notificaciones del shell local desbloqueado. */
export const getNotificationPreferences = (): Promise<NotificationPreferences> =>
  invoke('get_notification_preferences');
export const setNotificationPreferences = (
  prefs: NotificationPreferences,
): Promise<NotificationPreferences> => invoke('set_notification_preferences', { prefs });
/** Informa del chat abierto para evitar avisos con la ventana enfocada. */
export const waSetActiveChat = (chatJid: string | null, voiceChatJid?: string | null): Promise<void> => {
  const args: SetActiveChatArgs = voiceChatJid ? { chatJid, voiceChatJid } : { chatJid };
  return invoke('wa_set_active_chat', args);
};

/** Permiso del sistema y último error de entrega. */
export const getNotificationStatus = (): Promise<NotificationStatus> =>
  invoke('get_notification_status');
export const sendTestNotification = (kind: NotificationKind = 'direct'): Promise<void> =>
  invoke('send_test_notification', { kind });

/** Ajustes por tipo, sonidos y «No molestar». */
export const getNotificationDetails = (): Promise<NotificationDetailsView> =>
  invoke('get_notification_details');
export const setNotificationDetails = (
  params: NotificationDetailsInput,
): Promise<NotificationDetailsView> => invoke('set_notification_details', { params });
export const setChatNotificationSound = (
  chatJid: string,
  sound: SoundChoice | null,
): Promise<NotificationDetailsView> => invoke('set_chat_notification_sound', { chatJid, sound });
/** Copia la preferencia de la interfaz para «Marcar como leído». */
export const setNotificationReadReceipts = (readReceipts: boolean): Promise<void> =>
  invoke('set_notification_read_receipts', { readReceipts });
export const previewNotificationSound = (
  sound: SoundChoice,
  kind: NotificationKind,
): Promise<void> => invoke('preview_notification_sound', { sound, kind });
/** Abre el selector nativo; `null` si se cancela. */
export const importNotificationSound = (): Promise<NotificationDetailsView | null> =>
  invoke('import_notification_sound');
export const removeNotificationSound = (id: string): Promise<NotificationDetailsView> =>
  invoke('remove_notification_sound', { id });
export const openNotificationSettings = (): Promise<void> => invoke('open_notification_settings');
/** Chat del aviso pulsado, una sola vez; `null` si no hay o la app está bloqueada. */
export const takeNotificationChat = (): Promise<string | null> => invoke('take_notification_chat');
export const onNotificationClick = (handler: () => void): Promise<UnlistenFn> =>
  listen('notification://open', handler);
export const onNotificationPermission = (handler: () => void): Promise<UnlistenFn> =>
  listen('notification://permission', handler);
