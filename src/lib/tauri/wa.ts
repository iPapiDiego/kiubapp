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

/** Carga mensajes ordenados por fecha, con paginación hacia atrás. */
export const waMessagesList = (params: import('../../types/wa').MessagesListParams): Promise<import('../../types/wa').MessagesListResult> => invoke('wa_messages_list', { params });
export const waSendText = (params: import('../../types/wa').SendTextParams): Promise<{ message: import('../../types/wa').Message }> => invoke('wa_send_text', { params });
export const waReact = (params: import('../../types/wa').ReactionParams): Promise<Record<string, never>> => invoke('wa_react', { params });
export const waMarkRead = (chatJid: string): Promise<Record<string, never>> => invoke('wa_mark_read', { chatJid });
export const waSetTyping = (chatJid: string, typing: boolean): Promise<Record<string, never>> => invoke('wa_set_typing', { chatJid, typing });
export const waSubscribePresence = (chatJid: string): Promise<Record<string, never>> => invoke('wa_subscribe_presence', { chatJid });
export const waOpenLink = (url: string): Promise<void> => invoke('wa_open_link', { url });
