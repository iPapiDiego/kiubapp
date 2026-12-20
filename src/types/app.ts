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
