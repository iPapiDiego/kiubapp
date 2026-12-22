import { invoke } from '@tauri-apps/api/core';
import type { ChatsListParams, ChatsListResult, WaStateEvent } from '../../types/wa';
import { isTauriRuntime } from '../platform';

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
/** Busca en el historial local del chat; before contiene next_cursor de la página anterior. */
export const waMessagesSearch = async (params: import('../../types/wa').MessagesSearchParams): Promise<import('../../types/wa').MessagesSearchResult> => isTauriRuntime() ? invoke('wa_messages_search', { params }) : (await import('./demo-search')).demoMessagesSearch(params);
/** Carga mensajes próximos a un resultado almacenado. */
export const waMessagesAround = async (params: import('../../types/wa').MessagesAroundParams): Promise<import('../../types/wa').MessagesListResult> => isTauriRuntime() ? invoke('wa_messages_around', { params }) : (await import('./demo-search')).demoMessagesAround(params);
/** Pide al teléfono o al canal mensajes anteriores a los más antiguos guardados. */
export const waMessagesOlder = (chatJid: string): Promise<import('../../types/wa').MessagesOlderResult> => invoke('wa_messages_older', { chatJid });
export const waSendText = (params: import('../../types/wa').SendTextParams): Promise<{ message: import('../../types/wa').Message }> => invoke('wa_send_text', { params });
export const waReact = (params: import('../../types/wa').ReactionParams): Promise<Record<string, never>> => invoke('wa_react', { params });
export const waMarkRead = (chatJid: string): Promise<Record<string, never>> => invoke('wa_mark_read', { chatJid });
export const waSetTyping = (chatJid: string, typing: boolean): Promise<Record<string, never>> => invoke('wa_set_typing', { chatJid, typing });
export const waSubscribePresence = (chatJid: string): Promise<Record<string, never>> => invoke('wa_subscribe_presence', { chatJid });
/** Publica disponibilidad propia; false también se acepta con la app bloqueada. */
export const waSetPresence = (available: boolean): Promise<Record<string, never>> => invoke('wa_set_presence', { available });
export const waOpenLink = (url: string): Promise<void> => invoke('wa_open_link', { url });

/** Multimedia se selecciona de forma nativa; las rutas permanecen en Rust. */
export const waMessageThumb = (chatJid: string, messageId: string): Promise<{ png: string | null }> => invoke('wa_message_thumb', { chatJid, messageId });
export const waGalleryList = (params: import('../../types/wa').GalleryParams): Promise<import('../../types/wa').GalleryResult> => invoke('wa_gallery_list', { params });
export const waStarredList = (params: import('../../types/wa').StarredParams): Promise<import('../../types/wa').GalleryResult> => invoke('wa_starred_list', { params });
export const waStar = (chatJid: string, messageId: string, starred: boolean): Promise<Record<string, never>> => invoke('wa_star', { chatJid, messageId, starred });
export const waMediaOpen = (chatJid: string, messageId: string): Promise<import('../../types/wa').MediaSource> => invoke('wa_media_open', { chatJid, messageId });
export const waMediaSaveAs = (chatJid: string, messageId: string): Promise<boolean> => invoke('wa_media_save_as', { chatJid, messageId });
export const waOpenDocument = (chatJid: string, messageId: string): Promise<void> => invoke('wa_open_document', { chatJid, messageId });
export const waPickAndSend = (chatJid: string, kind: 'image' | 'video' | 'audio' | 'document', caption: string | null, replyTo: string | null, clientId: string): Promise<{ message: import('../../types/wa').Message } | null> => invoke('wa_pick_and_send', { chatJid, kind, caption, replyTo, clientId });
export const waSendDropped = (index: number, chatJid: string, kind: 'image' | 'video' | 'audio' | 'document', caption: string | null, replyTo: string | null, clientId: string, batchId: string): Promise<{ message: import('../../types/wa').Message }> => invoke('wa_send_dropped', { index, chatJid, kind, caption, replyTo, clientId, batchId });

/** Perfil, estados, comunidades y llamadas del dispositivo vinculado. */
export const waProfileGet = (): Promise<import('../../types/wa').WaProfile> => invoke('wa_profile_get');
export const waProfileSetName = (name: string): Promise<Record<string, never> | null> => invoke('wa_profile_set_name', { name });
export const waProfileSetAbout = (about: string): Promise<Record<string, never> | null> => invoke('wa_profile_set_about', { about });
export const waProfileQr = (): Promise<{ png: string }> => invoke('wa_profile_qr');
export const waProfileQrRevoke = (): Promise<{ png: string } | null> => invoke('wa_profile_qr_revoke');
export const waPickProfilePhoto = (): Promise<never> => invoke('wa_pick_profile_photo');
export const waStatusesList = (): Promise<import('../../types/wa').WaStatusGroup[]> => invoke('wa_statuses_list');
export const waStatusSeen = (jid: string, id: string): Promise<Record<string, never>> => invoke('wa_status_seen', { jid, id });
export const waStatusReply = (params: import('../../types/wa').WaStatusReply): Promise<{ message: import('../../types/wa').Message }> => invoke('wa_status_reply', { params });
export const waStatusPostText = (params: import('../../types/wa').WaStatusPost): Promise<Record<string, never> | null> => invoke('wa_status_post_text', { params });
export const waCommunitiesList = (): Promise<import('../../types/wa').WaCommunity[]> => invoke('wa_communities_list');
export const waCallsList = (params: import('../../types/wa').WaCallsParams): Promise<import('../../types/wa').WaCall[]> => invoke('wa_calls_list', { params });
export const waCallReject = (callId: string): Promise<Record<string, never>> => invoke('wa_call_reject', { callId });
export const waOpenOfficialCall = (): Promise<boolean> => invoke('wa_open_official_call');

/** Descarta las rutas del último arrastre nativo. */
export const waClearDropped = (active?: boolean, batchId?: string): Promise<void> => invoke('wa_clear_dropped', { active, batchId });
