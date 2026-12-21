import { invoke } from '@tauri-apps/api/core';
import type { LockStatus } from '../../types/lock';

/** Only trusted local settings and lock windows may invoke these commands. */
export const lockStatus = (): Promise<LockStatus> => invoke('lock_status');
export const enablePin = (pin: string): Promise<LockStatus> => invoke('enable_pin', { pin });
export const changePin = (old: string, newPin: string): Promise<LockStatus> => invoke('change_pin', { old, new: newPin });
export const disablePin = (pin: string): Promise<LockStatus> => invoke('disable_pin', { pin });
export const unlock = (pin: string): Promise<LockStatus> => invoke('unlock', { pin });
export const lockNow = (): Promise<LockStatus> => invoke('lock_now');
export const setLockTimeout = (minutes: number): Promise<LockStatus> => invoke('set_lock_timeout', { minutes });
/** Reintenta el acceso al llavero tras un aviso de indisponibilidad. */
export const retryLock = (): Promise<LockStatus> => invoke('retry_lock');
