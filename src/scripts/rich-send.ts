/**
 * Punto de entrada de los envíos nuevos para la parte 2 (Composer/ConversationPane).
 *
 * - `richOutbox` es la cola compartida por chat (un `clientId` por intento; doble
 *   clic comparte promesa; libera antes el texto retenido con `releaseSend`).
 * - `sendPoll`, `sendLocation`, `sendContacts` y `sendSticker` devuelven el
 *   mensaje confirmado o `null` si se canceló por bloqueo o cambio de cuenta.
 * - `retryRichMessage` reintenta una burbuja propia fallida con su mismo id.
 * - `richErrorMessage` traduce los fallos a textos sencillos sin datos privados.
 *
 * Conexión en la parte 2 (Composer/ConversationPane):
 * - Montar `StickerPanel`, `PollComposer`, `LocationDialog` y `ContactPicker`
 *   pasando `chatJid`, `replyTo` y `onclose` por props (nunca de un almacén
 *   global); `onsent(message)` permite añadir la burbuja a la conversación.
 * - `RichBubble` ya está conectado en `MessageBubble` y `StatusPhotoDialog` en
 *   `StatusListPane`; no hace falta tocar esas burbujas.
 * - El outbox se vacía solo al bloquear o cambiar de cuenta.
 */
import { attachmentErrorCode } from '../lib/attachment-error';
import {
  waRetryMessage, waSendContacts, waSendLocation, waSendPoll, waSendSticker, waVotePoll,
} from '../lib/tauri/rich';
import type {
  SendContactsParams, SendLocationParams, SendPollParams, SendStickerParams,
} from '../types/rich';
import type { Message } from '../types/wa';
import { onAccountChange } from './account-reset';
import { RichOutbox } from './rich-outbox';
import { isConfirmedMessageStatus, retryClientIds } from './rich-window';

export const richOutbox = new RichOutbox();

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('shell-lock-changed', (event) => {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) {
      richOutbox.clear();
      retryClientIds().reset();
    }
  });
}
onAccountChange((change) => {
  if (change.type === 'reset') {
    richOutbox.clear();
    retryClientIds().reset();
  }
});

export const RICH_SEND_FALLBACK = 'No se pudo enviar. Inténtalo de nuevo.';
export const STICKER_FORMAT_ERROR =
  'Usa un .webp de hasta 512 px y 1 MB (500 KB si es fijo).';

export function newClientId(): string {
  return crypto.randomUUID();
}

export const STATUS_PHOTO_OFFLINE =
  'Sin conexión. Conéctate a WhatsApp para publicar.';

/** Errores de la foto de estado, con el texto visible sin códigos ni datos. */
export function photoErrorMessage(error: unknown): string {
  const code = attachmentErrorCode(error);
  if (code === 'media_offline') return STATUS_PHOTO_OFFLINE;
  if (code === 'media_unsupported_format') return 'Usa una foto JPEG o PNG.';
  if (code === 'media_too_large') return 'La foto es demasiado grande.';
  return 'No se pudo completar la acción. Inténtalo de nuevo.';
}

export function richErrorMessage(error: unknown, fallback = RICH_SEND_FALLBACK): string {
  const code = attachmentErrorCode(error);
  if (code === 'media_offline') return 'Sin conexión. Conéctate a WhatsApp para enviar.';
  if (code === 'media_too_large' || code === 'media_unsupported_format') {
    return STICKER_FORMAT_ERROR;
  }
  return fallback;
}

async function send<T extends { message: Message }>(
  jid: string,
  clientId: string,
  task: () => Promise<T>,
): Promise<Message | null> {
  const result = await richOutbox.run(jid, clientId, task);
  return result?.message ?? null;
}

export function sendPoll(
  chatJid: string,
  clientId: string,
  input: Omit<SendPollParams, 'chat_jid' | 'client_id'>,
): Promise<Message | null> {
  return send(chatJid, clientId, () =>
    waSendPoll({ ...input, chat_jid: chatJid, client_id: clientId }));
}

export function sendLocation(
  chatJid: string,
  clientId: string,
  input: Omit<SendLocationParams, 'chat_jid' | 'client_id'>,
): Promise<Message | null> {
  return send(chatJid, clientId, () =>
    waSendLocation({ ...input, chat_jid: chatJid, client_id: clientId }));
}

export function sendContacts(
  chatJid: string,
  clientId: string,
  input: Omit<SendContactsParams, 'chat_jid' | 'client_id'>,
): Promise<Message | null> {
  return send(chatJid, clientId, async () =>
    waSendContacts({ ...input, chat_jid: chatJid, client_id: clientId }));
}

export function sendSticker(
  chatJid: string,
  clientId: string,
  input: Omit<SendStickerParams, 'chat_jid' | 'client_id'>,
): Promise<Message | null> {
  return send(chatJid, clientId, () =>
    waSendSticker({ ...input, chat_jid: chatJid, client_id: clientId }));
}

/** Reintenta con el mismo `clientId` derivado del mensaje fallido. */
export async function retryRichMessage(chatJid: string, clientId: string): Promise<Message | null> {
  const message = await send(chatJid, clientId, () => waRetryMessage(chatJid, clientId));
  if (message && isConfirmedMessageStatus(message.status)) {
    retryClientIds().forgetClientId(clientId);
  }
  return message;
}

/** Vota o retira el voto; devuelve la encuesta confirmada por el sidecar. */
export async function voteInPoll(
  chatJid: string,
  messageId: string,
  options: number[],
): Promise<Message> {
  const result = await waVotePoll({ chat_jid: chatJid, message_id: messageId, options });
  return result.message;
}
