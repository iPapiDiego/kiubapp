/** Connection states emitted by the sidecar protocol. */
export type WaState = 'starting' | 'unpaired' | 'pairing' | 'connecting' | 'connected' | 'disconnected' | 'logged_out';
export interface WaStateEvent { state: WaState; reconnecting?: boolean }
export interface WaQrEvent { png: string; expires_in: number }
export interface WaPairCodeEvent { code: string }

/** Chat data received from the sidecar; timestamps are Unix seconds. */
export interface Chat {
  jid: string;
  name: string;
  kind: 'direct' | 'group';
  last: { preview: string; from_me: boolean; timestamp: number; status: 'pending' | 'sent' | 'delivered' | 'read' | null } | null;
  unread: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  favorite: boolean;
}

/** Filters and opaque pagination cursor for the chat list. */
export interface ChatsListParams {
  filter: 'all' | 'unread' | 'favorites' | 'groups';
  archived: boolean;
  query: string;
  limit: number;
  cursor: string | null;
}
export interface ChatsListResult { chats: Chat[]; next_cursor: string | null }
export interface PresenceEvent { jid: string; typing: boolean; online: boolean | null }
export interface SyncProgressEvent { percent: number }

/** Mensaje de conversación; el multimedia solo incluye metadatos. */
export interface Message {
  id: string; chat_jid: string; sender_jid: string; sender_name: string;
  from_me: boolean; timestamp: number;
  kind: 'text' | 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker' | 'location' | 'contact' | 'poll' | 'deleted' | 'unsupported';
  text: string | null; caption: string | null;
  media: { mime: string; size: number; duration_s: number; file_name: string; has_thumb: boolean } | null;
  quoted: { id: string; sender_name: string; preview: string } | null;
  reactions: Reaction[]; status: 'pending' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  edited: boolean; starred: boolean;
}
export interface Reaction { emoji: string; count: number; from_me: boolean }
export interface MessagesListParams { chat_jid: string; limit: number; before: string | null }
export interface MessagesListResult { messages: Message[]; next_before: string | null }
export interface SendTextParams { chat_jid: string; text: string; reply_to: string | null; client_id: string }
export interface ReactionParams { chat_jid: string; message_id: string; emoji: string }
export interface MessageStatusEvent { chat_jid: string; ids: string[]; status: 'pending' | 'sent' | 'delivered' | 'read' | 'failed' }
export interface MessageDeletedEvent { chat_jid: string; id: string }
export interface ReactionEvent { chat_jid: string; message_id: string; reactions: Reaction[] }

/** Filtros y resultados de galería y mensajes destacados. */
export type MediaKind = 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker';
export interface GalleryParams { kinds: MediaKind[]; chat_jid: string | null; before: string | null; limit: number }
export interface StarredParams { before: string | null; limit: number }
export interface GalleryResult { items: { message: Message }[]; next_before: string | null }
export interface MediaProgressEvent { chat_jid: string; message_id: string; received: number; total: number }
export interface MediaSource { url: string; mime: string }
