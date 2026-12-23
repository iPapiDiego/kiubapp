/** Preferencias no sensibles de notificaciones nativas. */
export interface NotificationPreferences {
  enabled: boolean;
  showContent: boolean;
  sound: boolean;
}

/** Permiso de avisos; `system` significa que lo gestiona el escritorio (Linux). */
export type NotificationPermission =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'unavailable'
  | 'system';

/** Estado de los avisos del sistema. */
export interface NotificationStatus {
  permission: NotificationPermission;
  error: string | null;
}
