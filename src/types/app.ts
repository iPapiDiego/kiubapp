/**
 * Tipos compartidos para comandos generales de la aplicación Tauri.
 */

export type AppPlatform = 'macos' | 'linux' | 'other';

export interface AppInfo {
  name: string;
  version: string;
  platform: AppPlatform;
}

export interface ClearCacheResult {
  memoryEntriesCleared: number;
  diskEntriesCleared: number;
}

/** Uso de la caché multimedia y de los datos locales de sesión, en bytes. */
export interface StorageUsage {
  usedBytes: number;
  limitBytes: number;
  photosBytes: number;
  videosBytes: number;
  audiosBytes: number;
  documentsBytes: number;
  othersBytes: number;
  chatsSessionBytes: number;
}

/** Resultado del diálogo de cierre de sesión y borrado local. */
export interface LogoutResult {
  cleared: boolean;
}
