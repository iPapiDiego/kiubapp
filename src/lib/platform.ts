import type { AppPlatform } from '../types';

/** Detecta la plataforma del navegador/WebView en el cliente. */
export function detectPlatform(): AppPlatform {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('mac')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return 'other';
}

/** Indica si el entorno actual está ejecutándose dentro de Tauri v2. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Devuelve la tecla modificadora nativa según el sistema operativo. */
export function getPrimaryModifier(platform: AppPlatform = detectPlatform()): 'Cmd' | 'Ctrl' {
  return platform === 'macos' ? 'Cmd' : 'Ctrl';
}
