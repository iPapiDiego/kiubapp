import type { WaState } from '../types/wa';

/** Espera máxima sin evento wa://qr antes de pedir un QR nuevo. */
export const QR_REFRESH_FALLBACK_MS = 30000;

/** Estados de sesión que muestran la vista de conexión en lugar de la vinculación. */
export function isSessionState(state: WaState | null): boolean {
  return state === 'connected' || state === 'connecting' || state === 'disconnected';
}

/** Texto de estado de la vista de sesión; «Reconectando…» si ya había conexión. */
export function sessionStatusText(state: WaState, reconnecting = false): string {
  if (state === 'connected') return '';
  if (state === 'disconnected') return 'Reconectando…';
  if (state === 'connecting') return reconnecting ? 'Reconectando…' : 'Conectando…';
  return '';
}

/** Detecta el rechazo de invoke que indica que el sidecar no está disponible. */
export function isSidecarUnavailable(error: unknown): boolean {
  const marker = 'sidecar_unavailable';
  if (typeof error === 'string') return error.includes(marker);
  if (error instanceof Error) return error.message.includes(marker);
  if (error && typeof error === 'object') {
    return Object.values(error as Record<string, unknown>).some(
      (value) => typeof value === 'string' && value.includes(marker),
    );
  }
  return false;
}
