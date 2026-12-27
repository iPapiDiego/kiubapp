/** Personas y grupos: datos de solo consulta que entrega el sidecar. */

export interface PersonRef {
  jid: string;
  name: string;
  /** Solo si es un teléfono de verdad; un LID nunca llega aquí. */
  phone?: string;
}

export type GroupRole = 'superadmin' | 'admin' | 'member';

export interface Participant extends PersonRef {
  /** LID cuando `jid` es el teléfono. */
  alias?: string;
  role: GroupRole;
  me?: boolean;
}

export interface CommonGroup { jid: string; name: string }

export interface GroupDetails {
  description: string;
  /** Segundos Unix. */
  created_at?: number;
  created_by?: PersonRef;
  admins_only_send: boolean;
  admins_only_edit: boolean;
  community?: CommonGroup;
  participants: Participant[];
}

export interface PersonInfo extends PersonRef {
  /** Cuando es true, about aún espera la red. */
  partial?: true;
  alias?: string;
  about: string | null;
  /** Grupos donde ha escrito según el historial de este equipo. */
  common_groups: CommonGroup[];
}

export interface MentionPerson extends PersonRef { id: string; me?: boolean }

export interface MessagesBySenderParams { chat_jid: string; sender: string; limit: number; before: string | null }

/** Quién se quiere ver en la ficha y desde qué conversación. */
export interface PersonTarget { jid: string; name: string; chatJid: string }
