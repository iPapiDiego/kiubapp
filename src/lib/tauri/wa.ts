import { invoke } from '@tauri-apps/api/core';
import type { WaStateEvent } from '../../types/wa';

/** Requests are restricted to the trusted, unlocked local shell. */
export const waStatus = (): Promise<WaStateEvent> => invoke('wa_status');
export const waPairQr = (): Promise<Record<string, unknown>> => invoke('wa_pair_qr');
export const waPairPhone = (phone: string): Promise<Record<string, unknown>> => invoke('wa_pair_phone', { phone });
export const waLogout = (): Promise<boolean> => invoke('wa_logout');
