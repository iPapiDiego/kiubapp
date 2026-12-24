export type DeleteScope = 'me' | 'everyone';

/** Duraciones de fijado en segundos; 0 quita el fijado. */
export type PinDuration = 0 | 86400 | 604800;

export interface MessageRef { chat_jid: string; message_id: string }
export interface EditMessageParams extends MessageRef { text: string; sent_at: number }
export interface DeleteMessageParams extends MessageRef { scope: DeleteScope }
export interface PinMessageParams extends MessageRef { duration_s: PinDuration }
export interface MessageInfoParams extends MessageRef { read_receipts: boolean }

export interface ChatPermissions { admin: boolean; can_pin: boolean }

/** Horas en segundos; 0 si no hay dato. */
export interface MessageInfoEntry {
  jid: string;
  name: string;
  delivered_at: number;
  read_at: number;
  played_at: number;
}

export interface MessageInfo {
  sent_at: number;
  status: string;
  group: boolean;
  voice: boolean;
  /** Las confirmaciones de lectura están apagadas en un chat de dos. */
  read_hidden: boolean;
  /** Falso si el mensaje es anterior a que se guardaran los recibos. */
  complete: boolean;
  entries: MessageInfoEntry[];
}

/** Cambio simulado en la demo, con la misma forma que los eventos del sidecar. */
export type DemoChange =
  | { type: 'edit'; message: import('./wa').Message }
  | { type: 'deleted'; chat_jid: string; id: string; removed: boolean }
  | { type: 'pinned'; pinned: import('./wa').PinnedMessage | null };
