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
