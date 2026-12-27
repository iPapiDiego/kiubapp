/** Preferencias no sensibles de notificaciones nativas. */
export interface NotificationPreferences {
  enabled: boolean;
  showContent: boolean;
  sound: boolean;
}

/** Tipos de aviso configurables. */
export type NotificationKind =
  | 'direct'
  | 'groups'
  | 'calls'
  | 'missed'
  | 'reactions'
  | 'statuses'
  | 'update';

/** `default`, `none`, `builtin:x`, `system:x` o `custom:id`. */
export type SoundChoice = string;

export interface NotificationTypeSetting {
  enabled: boolean;
  sound: SoundChoice;
}

/** Horario diario de «No molestar», en minutos desde las 00:00. */
export interface DndSchedule {
  from: number;
  to: number;
}

export interface CustomSound {
  id: string;
  label: string;
  ext: string;
}

/** Lo que la pantalla de ajustes puede cambiar. */
export interface NotificationDetailsInput extends Record<NotificationKind, NotificationTypeSetting> {
  groupsMentionsOnly: boolean;
  dndUntil: number | null;
  dndSchedule: DndSchedule | null;
}

export interface NotificationDetails extends NotificationDetailsInput {
  chatSounds: Record<string, SoundChoice>;
  custom: CustomSound[];
  readReceipts: boolean;
}

export interface NotificationDetailsView {
  details: NotificationDetails;
  systemSounds: string[];
}

/** Permiso de avisos; `system` significa que lo gestiona el escritorio (Linux). */
export type NotificationPermission =
  | 'granted'
  | 'denied'
  | 'not-determined'
  | 'unavailable'
  | 'system';

/** Chat abierto y, con dos paneles, chat de la grabación en curso. */
export type SetActiveChatArgs = Record<string, unknown> & {
  chatJid: string | null;
  voiceChatJid?: string;
};

/** Estado de los avisos del sistema. */
export interface NotificationStatus {
  permission: NotificationPermission;
  error: string | null;
}
