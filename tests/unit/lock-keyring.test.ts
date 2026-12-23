import { describe, expect, test } from 'bun:test';
import { keyringBlocked, lockCheckOutcome } from '../../src/scripts/lock-state';
import type { LockStatus } from '../../src/types';

const status = (locked: boolean, keyringUnavailable?: boolean): LockStatus => ({
  enabled: true,
  locked,
  timeoutMinutes: 5,
  retryAfterSeconds: 0,
  keyringUnavailable,
});

describe('llavero no disponible', () => {
  test('la app sigue bloqueada con aviso y no se desbloquea sola', () => {
    const blocked = status(true, true);
    expect(keyringBlocked(blocked)).toBe(true);
    expect(lockCheckOutcome(blocked, false)).toBe('locked');
    expect(keyringBlocked(status(false, false))).toBe(false);
    expect(keyringBlocked(status(true, false))).toBe(false);
    expect(keyringBlocked(null)).toBe(false);
  });
});
