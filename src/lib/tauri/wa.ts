import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AttachmentKind, AttachmentPickResult, ChatClearedEvent, ChatsListParams, ChatsListResult,
  SetDropTargetArgs, SetSplitPanelsArgs, WaStateEvent,
} from '../../types/wa';
import { readReadReceipts } from '../../scripts/receipts-preference';
import { isTauriRuntime } from '../platform';
import { AttachmentCommandError, attachmentErrorCode } from '../attachment-error';

/** Envuelve los comandos de adjuntos para conservar el código estable en el rechazo. */
async function invokeAttachment<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new AttachmentCommandError(attachmentErrorCode(error));
  }
}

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
export const waSendText = (params: import('../../types/wa').SendTextParams): Promise<{ message: import('../../types/wa').Message }> => invoke(params.reply_chat_jid ? 'wa_send_private_reply' : 'wa_send_text', { params });
export const waReact = (params: import('../../types/wa').ReactionParams): Promise<Record<string, never>> => invoke('wa_react', { params });
/** Con las confirmaciones apagadas, solo los dispositivos propios se enteran de la lectura. */
const receipts = (): import('../../types/wa').ReadReceiptsArg => ({ readReceipts: readReadReceipts() });
export const waMarkRead = (chatJid: string): Promise<Record<string, never>> => invoke('wa_mark_read', { chatJid, ...receipts() });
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
/** Niveles 0–100 de un audio sin forma de onda; `null` si no se pueden calcular. */
export const waAudioWaveform = (chatJid: string, messageId: string): Promise<number[] | null> => invoke('wa_audio_waveform', { chatJid, messageId });
/** Con `sound` entrega el audio de un sticker en lugar de su imagen. */
export const waMediaOpen = (chatJid: string, messageId: string, sound?: boolean): Promise<import('../../types/wa').MediaSource> => invoke('wa_media_open', { chatJid, messageId, sound });
/** Pide al sidecar que devuelva al sistema la memoria libre; no cierra nada. */
export const waFreeMemory = (): Promise<void> => invoke('wa_free_memory');
export const waMediaSaveAs = (chatJid: string, messageId: string): Promise<boolean> => invoke('wa_media_save_as', { chatJid, messageId });
export const waOpenDocument = (chatJid: string, messageId: string): Promise<void> => invoke('wa_open_document', { chatJid, messageId });
/** Vista previa QuickLook del documento (macOS); `generate` permite descargarlo una vez. */
export const waDocumentPreview = (chatJid: string, messageId: string, generate = false): Promise<import('../../types/wa').DocumentPreviewResult> => invoke('wa_document_preview', { chatJid, messageId, generate });
/** Separa todo el lote a la cola de salida de Rust; después se sube archivo a archivo. */
export const waEnqueueDropped = (batchId: string, items: import('../../types/wa').AttachmentOrder[]): Promise<void> => invoke('wa_enqueue_dropped', { batchId, items });
/** Sube un archivo ya encolado; Rust solo necesita clientId, el resto lo guardó al encolar. */
export const waSendDropped = (index: number, chatJid: string, kind: AttachmentKind, caption: string | null, replyTo: string | null, clientId: string, batchId: string): Promise<{ message: import('../../types/wa').Message }> => invokeAttachment('wa_send_dropped', { index, chatJid, kind, caption, replyTo, clientId, batchId });

/** Perfil, estados, comunidades y llamadas del dispositivo vinculado. */
export const waProfileGet = (): Promise<import('../../types/wa').WaProfile> => invoke('wa_profile_get');
export const waProfileSetName = (name: string): Promise<Record<string, never> | null> => invoke('wa_profile_set_name', { name });
export const waProfileSetAbout = (about: string): Promise<Record<string, never> | null> => invoke('wa_profile_set_about', { about });
export const waProfileQr = (): Promise<{ png: string }> => invoke('wa_profile_qr');
export const waProfileQrRevoke = (): Promise<{ png: string } | null> => invoke('wa_profile_qr_revoke');
export const waPickProfilePhoto = (): Promise<never> => invoke('wa_pick_profile_photo');
export const waStatusesList = (): Promise<import('../../types/wa').WaStatusGroup[]> => invoke('wa_statuses_list');
export const waStatusSeen = (jid: string, id: string): Promise<Record<string, never>> => invoke('wa_status_seen', { jid, id, ...receipts() });
export const waStatusReply = (params: import('../../types/wa').WaStatusReply): Promise<{ message: import('../../types/wa').Message }> => invoke('wa_status_reply', { params });
export const waStatusPostText = (params: import('../../types/wa').WaStatusPost): Promise<Record<string, never> | null> => invoke('wa_status_post_text', { params });
export const waCommunitiesList = (): Promise<import('../../types/wa').WaCommunity[]> => invoke('wa_communities_list');
export const waCommunitiesLocal = (): Promise<import('../../types/wa').LocalCommunities> => invoke('wa_communities_list', { localOnly: true });
export const waCallsList = (params: import('../../types/wa').WaCallsParams): Promise<import('../../types/wa').WaCall[]> => invoke('wa_calls_list', { params });
/** Llamadas de una conversación, de la más reciente a la más antigua (hasta 200). */
export const waCallsChat = (chatJid: string): Promise<import('../../types/wa').WaCall[]> => invoke('wa_calls_chat', { chatJid });
export const waCallReject = (callId: string): Promise<Record<string, never>> => invoke('wa_call_reject', { callId });
/** macOS: si la app oficial está instalada (no la abre). Linux: siempre `true`. */
export const waOfficialAppInstalled = (): Promise<boolean> => invoke('wa_official_app_installed');
export const waOpenOfficialCall = (): Promise<boolean> => invoke('wa_open_official_call');

/** Descarta el lote de adjuntos; no toca los que esperan reintento. */
export const waClearDropped = (active?: boolean, batchId?: string, chatJid?: string | null): Promise<void> => invoke('wa_clear_dropped', { active, batchId, chatJid });
/** Chat bajo el puntero durante un arrastre (null fuera de los paneles). */
export const waSetDropTarget = (chatJid: string | null): Promise<void> => {
  const args: SetDropTargetArgs = { chatJid };
  return invoke('wa_set_drop_target', args);
};
/** Avisa a Rust si hay dos paneles abiertos (por defecto, uno). */
export const waSetSplitPanels = (twoPanels: boolean): Promise<void> => {
  const args: SetSplitPanelsArgs = { twoPanels };
  return invoke('wa_set_split_panels', args);
};
/** Selector múltiple: añade al lote (o crea uno) y devuelve el lote y los rechazados con su motivo. */
export const waPickAttachments = (kind: AttachmentKind, batchId: string | null): Promise<AttachmentPickResult> => invokeAttachment('wa_pick_attachments', { kind, batchId });
/** Lee la imagen del portapapeles tras Cmd/Ctrl+V y la suma al lote del chat activo. */
export const waPasteAttachment = (chatJid: string, batchId: string | null): Promise<AttachmentPickResult & { text?: string }> => invokeAttachment('wa_paste_attachment', { chatJid, batchId });
/** Quita un adjunto; los índices de los demás no cambian. */
export const waRemoveAttachment = (batchId: string, index: number): Promise<void> => invoke('wa_remove_attachment', { batchId, index });
/** Reenvía un adjunto que falló, identificado por su clientId. */
export const waRetryAttachment = (clientId: string): Promise<{ message: import('../../types/wa').Message }> => invokeAttachment('wa_retry_attachment', { clientId });
/** Olvida un adjunto que falló sin reenviarlo. */
export const waDiscardAttachment = (clientId: string, chatJid: string): Promise<void> => invoke('wa_discard_attachment', { clientId, chatJid });

/** Cambia un chat en WhatsApp; durationS solo con mute (28800, 604800 o null = siempre). Después llega chat_upsert. */
export const waChatAction = (chatJid: string, action: import('../../types/wa').ChatActionKind, durationS: number | null): Promise<Record<string, never>> => invoke('wa_chat_action', { chatJid, action, durationS, ...receipts() });
/** Datos del panel de un chat; about y member_count son null sin conexión. */
export const waChatInfo = (chatJid: string, localOnly?: boolean): Promise<import('../../types/wa').ChatInfo> => invoke('wa_chat_info', { chatJid, localOnly });
/** Foto de perfil grande en caché privada; png es null si no hay o falla. */
export const waChatAvatarFull = (jid: string): Promise<{ png: string | null }> => invoke('wa_chat_avatar_full', { jid });

/** Consulta el enlace fuera de la interfaz y devuelve un token efímero. */
export const waLinkPreview = (url: string, requestId?: string): Promise<{ preview: import('../../types/wa').OutgoingLinkPreview | null }> => invoke('wa_link_preview', { url, requestId });
export const waCancelLinkPreview = (requestId: string): Promise<void> => invoke('wa_cancel_link_preview', { requestId });

/** Aviso de chat vaciado desde otro dispositivo; Rust ya validó el contenido. */
export const onChatCleared = (handler: (event: ChatClearedEvent) => void): Promise<UnlistenFn> =>
  listen<ChatClearedEvent>('wa://chat-cleared', ({ payload }) => {
    if (!payload || typeof payload.chat_jid !== 'string' || !payload.chat_jid
      || !Number.isInteger(payload.before) || payload.before <= 0) return;
    handler({ chat_jid: payload.chat_jid, before: payload.before });
  });
