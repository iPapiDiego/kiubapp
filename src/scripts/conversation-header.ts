import type { ChatKind } from '../types/wa';

/** Controles de la cabecera de la conversación que aplican a cada chat. */
export interface ConversationHeaderActions {
  unarchive: boolean;
  videoCall: boolean;
  voiceCall: boolean;
  search: boolean;
  media: boolean;
}

export interface HeaderChat {
  kind: ChatKind;
  archived?: boolean;
}

/** Llamadas solo en chats directos y grupos, igual que la sección Llamadas. */
export function callsAllowed(kind: ChatKind): boolean {
  return kind === 'direct' || kind === 'group';
}

/**
 * La lupa siempre está; en archivados solo Desarchivar y buscar; llamadas solo
 * en directos/grupos; multimedia en cualquier chat (incluidos canales).
 */
export function conversationHeaderActions(chat: HeaderChat): ConversationHeaderActions {
  if (chat.archived) {
    return { unarchive: true, videoCall: false, voiceCall: false, search: true, media: false };
  }
  const callable = callsAllowed(chat.kind);
  return {
    unarchive: false,
    videoCall: callable,
    voiceCall: callable,
    search: true,
    media: true,
  };
}
