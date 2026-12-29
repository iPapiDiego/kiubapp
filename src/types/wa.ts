/** Connection states emitted by the sidecar protocol. */
export type WaState = 'starting' | 'unpaired' | 'pairing' | 'connecting' | 'connected' | 'disconnected' | 'logged_out';
export interface WaStateEvent {
  state: WaState;
  reconnecting?: boolean;
  history?: 'complete' | 'partial' | 'missing';
  /** Ya pasaron 30 minutos conectada sin bloques y el historial no se completó. */
  history_offer?: boolean;
  /** El historial aún puede seguir llegando. */
  history_waiting?: boolean;
  history_chats?: number;
  history_percent?: number;
}
export interface WaQrEvent { png: string; expires_in: number }
export interface WaPairCodeEvent { code: string }

export type ChatKind = 'direct' | 'group' | 'channel' | 'broadcast';

/** Tipos de mensaje compartidos por Message y por chat.last.kind. */
export type MessageKind = 'text' | 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker' | 'location' | 'live_location' | 'contact' | 'poll' | 'group_invite' | 'ptv' | 'product' | 'order' | 'newsletter_invite' | 'event' | 'deleted' | 'unsupported' | 'waiting' | 'system';

/** Resumen del último mensaje; los metadatos opcionales pueden faltar en filas antiguas sin reparar. */
export interface ChatLast {
  preview: string;
  from_me: boolean;
  timestamp: number;
  status: 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  kind?: MessageKind;
  duration_s?: number;
  sender_name?: string;
}

/** Llamada más reciente de un chat; se deriva del registro, no es un mensaje. */
export type ChatCall = Pick<WaCall, 'direction' | 'kind' | 'timestamp' | 'duration_s'>;

/** Chat data received from the sidecar; timestamps are Unix seconds. */
export interface Chat {
  jid: string;
  name: string;
  kind: ChatKind;
  last: ChatLast | null;
  call?: ChatCall;
  unread: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  favorite: boolean;
  contact_only?: boolean;
  /** Grupo dentro de una comunidad: JID de la comunidad padre. */
  community_jid?: string;
  /** El chat es el grupo padre de una comunidad. */
  is_community?: boolean;
  /** Grupo de avisos de una comunidad. */
  is_announcement?: boolean;
}

/** Filters and opaque pagination cursor for the chat list. */
export type ChatsListFilter = 'all' | 'unread' | 'favorites' | 'groups' | 'channels' | 'communities';
export interface ChatsListParams {
  filter: ChatsListFilter;
  archived: boolean;
  query: string;
  limit: number;
  cursor: string | null;
}
export interface ChatsListResult { chats: Chat[]; next_cursor: string | null }
/** Persona que está escribiendo en un grupo. */
export interface TypingPerson { jid: string; name: string }
export interface PresenceEvent {
  jid: string;
  typing: boolean;
  /** Solo grupos: quién escribe, en orden de llegada. */
  typing_by?: TypingPerson[];
  online: boolean | null;
  /** Segundos Unix; ausente con el sidecar anterior o si WhatsApp no lo informa. */
  last_seen?: number | null;
}
/** Preferencia que acompaña a toda orden capaz de enviar un visto. */
export interface ReadReceiptsArg { readReceipts: boolean }
/** Estado de presencia de un chat, sin su identificador. */
export type ChatPresenceState = Omit<PresenceEvent, 'jid'>;
export interface SyncProgressEvent {
  percent: number;
  phase?: 'syncing' | 'stalled' | 'complete';
  chats?: number;
}

/** Motivo estable de fallo al adjuntar o enviar archivos. */
export type AttachmentErrorCode = 'media_unsupported_format' | 'media_too_large' | 'media_offline';
/** Tipo de archivo admitido en la bandeja. */
export type AttachmentKind = 'image' | 'video' | 'audio' | 'document';
/** Rechazo de un archivo concreto; nunca incluye rutas ni nombres. */
export interface AttachmentRejected {
  code: AttachmentErrorCode;
  /** Límite real en MiB cuando el motivo es demasiado grande. */
  limitMb?: number;
}
/** Resultado de abrir el selector de adjuntos. */
export interface AttachmentPickResult {
  files: Attachment[];
  rejected: AttachmentRejected[];
  selected: number;
}

/** Mensaje de conversación; el multimedia solo incluye metadatos. */
export interface Message {
  id: string; chat_jid: string; sender_jid: string; sender_name: string;
  from_me: boolean; timestamp: number;
  kind: MessageKind;
  text: string | null; caption: string | null;
  media: { mime: string; size: number; duration_s: number; file_name: string; has_thumb: boolean; width?: number; height?: number; /** Audios: hasta 64 niveles 0–100, si el mensaje los trae. */ waveform?: number[]; /** Sticker con audio. */ has_sound?: boolean } | null;
  /** Vista previa que ya traía el mensaje; nunca se descarga nada. */
  link?: LinkPreview | null;
  /** Puntuación de reenvío; ausente si no llegó ni salió reenviado. */
  forwarded?: number;
  /** Ver una vez: no se reenvía ni se copia. */
  view_once?: boolean;
  quoted: { /** Grupo citado cuando la cita viene de otro chat. */ chat_jid?: string; id: string; sender_jid?: string; sender_name: string; preview: string; kind?: MessageKind; has_thumb?: boolean; available?: boolean } | null;
  reactions: Reaction[]; status: 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  edited: boolean; starred: boolean;
  /** Solo en burbujas locales fallidas: motivo tipado, nunca llega del historial. */
  failure?: AttachmentErrorCode;
  /** Encuesta recibida o propia; los mensajes antiguos no traen datos. */
  poll?: import('./rich').MessagePoll | null;
  /** Ubicación compartida; sin URL ni miniatura. */
  location?: import('./rich').MessageLocation | null;
  /** Tarjetas de contacto ya interpretadas; nunca la vCard cruda. */
  contacts?: import('./rich').ContactCard[] | null;
}
export interface LinkPreview { url: string; domain: string; title: string; description: string; has_thumb: boolean; thumb?: string | null; width?: number; height?: number }
export interface Reaction { emoji: string; count: number; from_me: boolean }
/** Mensaje fijado visible en la conversación. */
export interface PinnedMessage { id: string; preview: string }
export interface MessagesListParams { chat_jid: string; limit: number; before: string | null }
export interface MessagesListResult { messages: Message[]; next_before: string | null; pinned: PinnedMessage | null }
export type OlderStatus = 'ok' | 'empty' | 'timeout' | 'offline' | 'no_anchor' | 'busy';
export interface MessagesOlderResult { status: OlderStatus; messages: Message[]; next_before: string | null }
export interface MessagesSearchParams { chat_jid: string; text: string; limit: number; before: string | null }
export interface MessageSearchResult { id: string; sender_jid: string; sender_name: string; timestamp: number; from_me: boolean; kind: MessageKind; snippet: string }
export interface MessagesSearchResult { results: MessageSearchResult[]; next_cursor: string | null }
export interface MessagesAroundParams { chat_jid: string; message_id: string; limit: number }
export interface ChatPinnedEvent { chat_jid: string; pinned: PinnedMessage | null }
/** Chat vaciado desde el teléfono u otro dispositivo: borra hasta `before` (segundos Unix). */
export interface ChatClearedEvent { chat_jid: string; before: number }
/** `reply_chat_jid`: grupo del mensaje citado al responder en privado. `mentions`: JID de las personas mencionadas al escribir en un grupo; opcional. */
export interface SendTextParams { chat_jid: string; text: string; reply_to: string | null; client_id: string; reply_chat_jid?: string; mentions?: string[]; link_preview_token?: string }
export interface ReactionParams { chat_jid: string; message_id: string; emoji: string }
export interface MessageStatusEvent { chat_jid: string; ids: string[]; status: 'pending' | 'sent' | 'delivered' | 'read' | 'failed' }
export interface MessageDeletedEvent { chat_jid: string; id: string; removed?: boolean }
export interface ReactionEvent { chat_jid: string; message_id: string; reactions: Reaction[] }

/** Filtros y resultados de galería y mensajes destacados. */
export type MediaKind = 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker';
export interface GalleryParams { kinds: MediaKind[]; chat_jid: string | null; before: string | null; limit: number }
export interface StarredParams { before: string | null; limit: number; chat_jid?: string | null }
export interface GalleryResult { items: { message: Message }[]; next_before: string | null }
/** Posición del arrastre sobre la vista en píxeles CSS; `x`/`y` solo con `active`. */
export interface DragStateEvent {
  active: boolean;
  x?: number;
  y?: number;
}
/** Motivo por el que Rust no añadió el archivo soltado. */
export type DropRejectedReason = 'other_chat' | 'not_ready' | 'read_only';
/** Aviso de soltado rechazado; nunca proviene de contenido del archivo. */
export interface DropRejectedEvent {
  reason: DropRejectedReason;
  chatJid?: string | null;
}
/** Argumento de `wa_set_drop_target`: chat bajo el puntero o null. */
export type SetDropTargetArgs = Record<string, unknown> & { chatJid: string | null };
/** Argumento de `wa_set_split_panels`: si hay dos paneles abiertos. */
export type SetSplitPanelsArgs = Record<string, unknown> & { twoPanels: boolean };
export interface MediaProgressEvent { chat_jid: string; message_id: string; received: number; total: number }
export interface MediaSource {
  url: string;
  mime: string;
  /** Copia reducida para burbujas y galería; el original queda para el visor. */
  preview_url?: string;
}

/** Vista previa de un documento en macOS; `url` es null si no hay o falló. */
export interface DocumentPreviewResult {
  url: string | null;
}

/** Información de perfil y contenidos efímeros de WhatsApp. */
export interface WaProfile { name: string; about: string; phone_formatted: string; avatar: string | null }
export interface WaStatusItem { id: string; kind: 'text' | 'image' | 'video'; text: string | null; background: string | null; timestamp: number; viewed: boolean }
export interface WaStatusGroup { jid: string; name: string; items: WaStatusItem[] }
export interface WaStatusReply { jid: string; id: string; text: string; client_id: string }
export interface WaStatusPost { text: string; background: string; client_id: string }
export interface WaCommunityGroup { jid: string; name: string; last: Chat['last']; is_announcement: boolean }
export interface WaCommunity { jid: string; name: string; avatar_available: boolean; groups: WaCommunityGroup[]; member_count: number }
export interface WaAvatarChanged { jid: string }
/** Árbol guardado; las fotos, recuentos y grupos no unidos aún son desconocidos. */
export interface LocalCommunities {
  partial: true;
  communities: Array<Omit<WaCommunity, 'avatar_available' | 'member_count'> & { avatar_available: null; member_count: null }>;
}
export interface WaCall { id: string; chat_jid: string; name: string; direction: 'in' | 'out' | 'missed'; kind: 'voice' | 'video'; timestamp: number; duration_s: number | null }
export interface WaCallsParams { before: string | null; limit: number }
export interface WaIncomingCall { call_id: string; chat_jid: string; name: string; kind: 'voice' | 'video'; muted: boolean }
/** La llamada dejó de sonar: colgaron, se contestó o rechazó en otro dispositivo o llegó su registro. */
export interface WaCallEnded { call_id: string; chat_jid: string; reason: 'terminated' | 'accepted_elsewhere' | 'rejected' | 'logged' }
/** Cambió el registro de llamadas de un chat. */
export interface WaCallLog { chat_jid: string }

/** Adjunto en espera de envío; la ruta permanece en Rust. */
export interface Attachment {
  batchId: string;
  index: number;
  name: string;
  kind: AttachmentKind;
  size: number;
  /** Solo foto y video: copia temporal servida por el protocolo asset. */
  preview: MediaSource | null;
  error?: string;
}
/** Datos de envío de un archivo del lote (wa_enqueue_dropped). */
export interface AttachmentOrder {
  index: number;
  chatJid: string;
  kind: Attachment['kind'];
  caption: string | null;
  replyTo: string | null;
  clientId: string;
  mentions?: string[];
}
/** Alias conservado para el arrastre. */
export type DroppedFile = Attachment;

/** Acciones sobre un chat; se confirman con WhatsApp antes de guardarse. */
export type ChatActionKind = 'mute' | 'unmute' | 'pin' | 'unpin' | 'archive' | 'unarchive' | 'mark_read' | 'mark_unread';
/** Datos del panel de información; los campos null no están disponibles. */
export interface ChatInfo {
  /** Cuando es true, about, member_count y group aún esperan la red. */
  partial?: true;
  jid: string;
  name: string;
  kind: ChatKind;
  phone_formatted: string | null;
  about: string | null;
  member_count: number | null;
  media_count: number;
  starred_count: number;
  /** Solo grupos con conexión. */
  group?: import('./people').GroupDetails;
  /** Solo chats de dos. */
  common_groups?: import('./people').CommonGroup[];
  pinned?: PinnedMessage;
}

/** Metadatos efímeros obtenidos por el sidecar para el compositor. */
export interface OutgoingLinkPreview { token: string; url: string; domain: string; title: string; description: string; thumb: string | null; width: number; height: number }
