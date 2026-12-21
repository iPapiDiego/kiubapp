import { describe, expect, test } from 'bun:test';
import { LOCK_STATUS_TIMEOUT_MS, lockCheckOutcome } from '../../src/scripts/lock-state';
import type { LockStatus } from '../../src/types';

const status = (enabled: boolean, locked: boolean): LockStatus => ({
  enabled,
  locked,
  timeoutMinutes: 5,
  retryAfterSeconds: 0,
});

describe('bloqueo inicial fail-closed', () => {
  test('sin respuesta sigue cubierto y no se desbloquea por timeout', () => {
    expect(LOCK_STATUS_TIMEOUT_MS).toBe(3000);
    expect(lockCheckOutcome(null, false)).toBe('pending');
    expect(lockCheckOutcome(null, true)).toBe('locked');
  });

  test('solo se oculta cuando lockStatus confirma que no está bloqueado', () => {
    expect(lockCheckOutcome(status(false, false), false)).toBe('unlocked');
    expect(lockCheckOutcome(status(true, false), false)).toBe('unlocked');
    expect(lockCheckOutcome(status(true, true), true)).toBe('locked');
  });
});
