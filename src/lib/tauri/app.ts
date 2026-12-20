import { invoke } from '@tauri-apps/api/core';
import type { AppInfo, ClearCacheResult, LogoutResult } from '../../types';

/** Obtiene metadatos básicos de la aplicación y la plataforma actual. */
export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('get_app_info');
}

/** Limpia la caché en memoria y en disco sin cerrar la sesión de WhatsApp Web. */
export async function clearAppCache(): Promise<ClearCacheResult> {
  return invoke<ClearCacheResult>('clear_app_cache');
}

/** Pide confirmación antes de borrar la sesión y los datos de navegación. */
export async function logoutAndClearData(): Promise<LogoutResult> {
  return invoke<LogoutResult>('logout_and_clear_data');
}
