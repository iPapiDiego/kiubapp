/** Reenvío, cita privada y acciones sobre archivos. Espejo de `commands/wa_forward.rs`. */
export interface ForwardTarget { chat_jid: string; client_id: string }
export interface ForwardParams {
  chat_jid: string;
  message_id: string;
  targets: ForwardTarget[];
  /** Una confirmación: agrupa sus envíos para el tope de 30. */
  batch_id: string;
  total: number;
}
export interface ForwardResult { results: { chat_jid: string; ok: boolean }[] }
/** Rectángulo del botón de origen, en píxeles CSS, para anclar «Compartir». */
export interface ShareAnchor { x: number; y: number; width: number; height: number }
