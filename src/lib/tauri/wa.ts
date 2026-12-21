import { invoke } from '@tauri-apps/api/core';
import type { ChatsListParams, ChatsListResult, WaStateEvent } from '../../types/wa';

/** Requests are restricted to the trusted, unlocked local shell. */
export const waStatus = (): Promise<WaStateEvent> => invoke('wa_status');
export const waPairQr = (): Promise<Record<string, unknown>> => invoke('wa_pair_qr');
export const waPairPhone = (phone: string): Promise<Record<string, unknown>> => invoke('wa_pair_phone', { phone });
export const waLogout = (): Promise<boolean> => invoke('wa_logout');

/** Loads one page of chats with the requested filters. */
export const waChatsList = (params: ChatsListParams): Promise<ChatsListResult> => invoke('wa_chats_list', { params });
/** Loads a cached avatar thumbnail, when available. */
export const waChatAvatar = (jid: string): Promise<{ png: string | null }> => invoke('wa_chat_avatar', { jid });
