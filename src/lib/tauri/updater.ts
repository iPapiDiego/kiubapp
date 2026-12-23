import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { UpdaterStatus } from '../../types';

/** Estado actual del actualizador; nunca incluye el token ni URLs. */
export function updaterStatus(): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_status');
}

/** Valida el token contra GitHub y lo guarda en el llavero del sistema. */
export function updaterSaveToken(token: string): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_save_token', { token });
}

/** Borra el token del llavero. */
export function updaterClearToken(): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_clear_token');
}

/** Busca una versión publicada más nueva. */
export function updaterCheck(): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_check');
}

/** Descarga, verifica la firma e instala la actualización disponible. */
export function updaterInstall(): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_install');
}

/** Abre en el navegador la página de la versión; la URL la decide Rust. */
export function updaterOpenReleasePage(): Promise<void> {
  return invoke<void>('updater_open_release_page');
}

/** Reinicia la app después de cerrar el sidecar de forma ordenada. */
export function updaterRestart(): Promise<void> {
  return invoke<void>('updater_restart');
}

/** Activa o desactiva la búsqueda diaria al iniciar. */
export function updaterSetCheckOnStartup(enabled: boolean): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_set_check_on_startup', { enabled });
}

/** Activa o desactiva la descarga e instalación automáticas. */
export function updaterSetAutoUpdate(enabled: boolean): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>('updater_set_auto_update', { enabled });
}

/** Escucha los cambios de estado y progreso emitidos por Rust. */
export function onUpdaterState(handler: (status: UpdaterStatus) => void): Promise<UnlistenFn> {
  return listen<UpdaterStatus>('updater://state', (event) => handler(event.payload));
}
