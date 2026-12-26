import type { AttachmentKind } from './wa';
/** Datos sin ruta de una copia privada recuperable. */
export interface FailedAttachment {
  client_id: string; chat_jid: string; kind: AttachmentKind; name: string; size: number;
  caption: string | null; reply_to: string | null; created_at: number; mentions: string[];
}
