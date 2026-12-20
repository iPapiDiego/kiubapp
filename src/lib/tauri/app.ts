import { invoke } from '@tauri-apps/api/core';
import type { AppInfo, ClearCacheResult } from '../../types';

/** Obtiene metadatos básicos de la aplicación y la plataforma actual. */
export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('get_app_info');
}

/** Limpia la caché en memoria y en disco sin cerrar la sesión de WhatsApp Web. */
export async function clearAppCache(): Promise<ClearCacheResult> {
  return invoke<ClearCacheResult>('clear_app_cache');
}
