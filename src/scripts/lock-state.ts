import type { LockStatus } from '../types';

/** Tiempo máximo de espera inicial de lockStatus antes de seguir bloqueado. */
export const LOCK_STATUS_TIMEOUT_MS = 3000;

export type LockCheckOutcome = 'pending' | 'locked' | 'unlocked';

/** Resultado fail-closed: sin confirmación de desbloqueo la pantalla sigue cubierta. */
export function lockCheckOutcome(status: LockStatus | null, timedOut: boolean): LockCheckOutcome {
  if (status) return status.locked ? 'locked' : 'unlocked';
  return timedOut ? 'locked' : 'pending';
}
