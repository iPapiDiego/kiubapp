/** Encuesta tal como se pinta en una burbuja. */
export interface PollOption {
  name: string;
  votes: number;
  mine: boolean;
  /** SHA-256 del nombre original si el recibido se recortó. */
  hash?: string;
}

export interface MessagePoll {
  question: string;
  options: PollOption[];
  multiple: boolean;
  voters: number;
}

/** Ubicación compartida; sin URL ni miniatura. */
export interface MessageLocation {
  latitude: number;
  longitude: number;
  name: string;
  address: string;
}

export interface ContactPhone {
  number: string;
  wa_id: string;
}

/** Tarjeta de contacto ya interpretada; nunca la vCard cruda. */
export interface ContactCard {
  name: string;
  phones: ContactPhone[];
}

/** Sticker de la biblioteca local, sin bytes ni rutas. */
export interface Sticker {
  id: string;
  width: number;
  height: number;
  animated: boolean;
  saved: boolean;
}

export interface StickerList {
  saved: Sticker[];
  recent: Sticker[];
}

/** URL local de la copia en caché de un sticker. */
export interface StickerSource {
  url: string;
  mime: string;
  size: number;
}

/** Persona a la que se le puede compartir tarjeta; phone null si no se puede. */
export interface ContactPreview {
  jid: string;
  name: string;
  phone: string | null;
}

export interface ContactsPreviewResult {
  contacts: ContactPreview[];
}

export interface SendPollParams {
  chat_jid: string;
  client_id: string;
  question: string;
  options: string[];
  multiple: boolean;
  reply_to: string | null;
}

export interface VotePollParams {
  chat_jid: string;
  message_id: string;
  /** Índices de las opciones (0–11); vacío retira el voto. */
  options: number[];
}

export interface SendLocationParams {
  chat_jid: string;
  client_id: string;
  latitude: number;
  longitude: number;
  name: string | null;
  reply_to: string | null;
}

export interface SendContactsParams {
  chat_jid: string;
  client_id: string;
  jids: string[];
  reply_to: string | null;
}

export interface SendStickerParams {
  chat_jid: string;
  client_id: string;
  sticker_id: string;
  reply_to: string | null;
}

/** Vista previa privada de una foto de estado; solo se expone token y URL local. */
export interface StatusPhotoPreview {
  token: string;
  url: string;
  mime: 'image/jpeg' | 'image/png';
}

export interface StatusPhotoPost {
  token: string;
  caption: string | null;
  clientId: string;
}
