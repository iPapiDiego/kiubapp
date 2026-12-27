import { invoke } from '@tauri-apps/api/core';
import type {
  ContactsPreviewResult,
  SendContactsParams,
  SendLocationParams,
  SendPollParams,
  SendStickerParams,
  StatusPhotoPost,
  StatusPhotoPreview,
  Sticker,
  StickerList,
  StickerSource,
  VotePollParams,
} from '../../types/rich';
import type { Message } from '../../types/wa';

/** Crea una encuesta en un chat escribible. */
export const waSendPoll = (params: SendPollParams): Promise<{ message: Message }> =>
  invoke('wa_send_poll', { params });

/** Vota o retira el voto en una encuesta; los índices vacíos lo retiran. */
export const waVotePoll = (params: VotePollParams): Promise<{ message: Message }> =>
  invoke('wa_vote_poll', { params });

/** Comparte una ubicación con nombre opcional. */
export const waSendLocation = (params: SendLocationParams): Promise<{ message: Message }> =>
  invoke('wa_send_location', { params });

/** Abre en el navegador del sistema el mapa de unas coordenadas. */
export const waOpenLocation = (latitude: number, longitude: number): Promise<void> =>
  invoke('wa_open_location', { params: { latitude, longitude } });

/** Vista previa de los números que se compartirían de cada persona. */
export const waContactsPreview = (jids: string[]): Promise<ContactsPreviewResult> =>
  invoke('wa_contacts_preview', { params: { jids } });

/** Envía de 1 a 10 contactos como tarjetas. */
export const waSendContacts = (params: SendContactsParams): Promise<{ message: Message }> =>
  invoke('wa_send_contacts', { params });

/** Lista los stickers guardados y recientes de la biblioteca local. */
export const waStickerList = (): Promise<StickerList> => invoke('wa_sticker_list');

/** URL local de la copia en caché de un sticker de la biblioteca. */
export const waStickerOpen = (stickerId: string): Promise<StickerSource> =>
  invoke('wa_sticker_open', { stickerId });

/** Importa un `.webp` elegido en el diálogo nativo; null si se cancela. */
export const waStickerImport = (): Promise<Sticker | null> => invoke('wa_sticker_import');

/** Marca o desmarca un sticker de la biblioteca como guardado. */
export const waStickerSetSaved = (stickerId: string, saved: boolean): Promise<void> =>
  invoke('wa_sticker_set_saved', { params: { sticker_id: stickerId, saved } });

/** Guarda en la biblioteca un sticker recibido en un chat. */
export const waStickerSaveMessage = (chatJid: string, messageId: string): Promise<Sticker> =>
  invoke('wa_sticker_save_message', { params: { chat_jid: chatJid, message_id: messageId } });

/** Envía un sticker de la biblioteca local a un chat escribible. */
export const waSendSticker = (params: SendStickerParams): Promise<{ message: Message }> =>
  invoke('wa_send_sticker', { params });

/** Reintenta un envío propio fallido de los tipos ricos con el mismo clientId. */
export const waRetryMessage = (chatJid: string, clientId: string): Promise<{ message: Message }> =>
  invoke('wa_retry_message', { params: { chat_jid: chatJid, client_id: clientId } });

/** Elige una foto JPEG/PNG en el diálogo nativo; null si se cancela. */
export const waStatusPhotoPick = (): Promise<StatusPhotoPreview | null> =>
  invoke('wa_status_photo_pick');

/** Descarta la foto pendiente y borra su copia privada. */
export const waStatusPhotoClear = (): Promise<void> => invoke('wa_status_photo_clear');

/** Pide privacidad y confirmación nativa; publica la foto o devuelve null si se cancela. */
export const waStatusPostPhoto = (params: StatusPhotoPost): Promise<Record<string, never> | null> =>
  invoke('wa_status_post_photo', { params });

/** Borra un estado propio tras la confirmación nativa; null si se cancela. */
export const waStatusDelete = (id: string): Promise<Record<string, never> | null> =>
  invoke('wa_status_delete', { id });
