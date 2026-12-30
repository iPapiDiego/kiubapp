/** Contrato de Nuevo chat; los números solo viven en memoria de la interfaz. */
export interface NewChatContact { jid: string; name: string; phone: string; saved?: boolean; own?: boolean }
export type NewChatStatus = 'contacts' | 'ready' | 'found' | 'not_found' | 'offline' | 'limited' | 'incomplete' | 'unavailable';
export interface NewChatResult {
  status: NewChatStatus;
  jid?: string | null;
  name?: string | null;
  phone?: string | null;
  avatar?: string | null;
  own?: boolean;
  contacts?: NewChatContact[];
}
export type NewChatAction = 'contacts' | 'prepare' | 'lookup';
