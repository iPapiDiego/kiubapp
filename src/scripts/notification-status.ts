import type { NotificationPermission } from '../types/notifications';

export interface PermissionView {
  label: string;
  showSystemSettings: boolean;
  canTest: boolean;
}

const views: Record<NotificationPermission, PermissionView> = {
  granted: { label: 'Permitidas', showSystemSettings: false, canTest: true },
  denied: {
    label: 'Bloqueadas en Ajustes del Sistema',
    showSystemSettings: true,
    canTest: false,
  },
  'not-determined': {
    label: 'Sin preguntar: activa «Mostrar notificaciones»',
    showSystemSettings: false,
    canTest: false,
  },
  unavailable: { label: 'No disponibles', showSystemSettings: false, canTest: false },
  system: { label: 'Las gestiona tu escritorio', showSystemSettings: false, canTest: true },
};

/** Texto y acciones de Ajustes para cada estado del permiso. */
export function permissionView(permission: NotificationPermission): PermissionView {
  return views[permission];
}
