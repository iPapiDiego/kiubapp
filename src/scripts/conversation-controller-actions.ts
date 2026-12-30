import { waEnqueueDropped } from '../lib/tauri/wa';
import type { Message } from '../types/wa';
import type { ChatSelection } from './conversation-bus';
import { mediaUi } from './conversation-media-state.svelte';
import {
  createMediaCommands, sendTurn, uploads, type MediaActionHost,
} from './conversation-media-actions';
import { createReactions } from './conversation-reactions';
import { createFailedAttachmentUi } from './failed-attachment-ui';
import { reportActiveChatNow } from './conversation-controller-lifecycle';
import { mediaHostForChat, reactionHostForChat } from './conversation-panel-swap';
import type { createTextSender } from './conversation-text';

interface ActionsOptions {
  native: boolean;
  getLocked: () => boolean;
  isOnline: () => boolean;
  isReadOnly: () => boolean;
  getChat: () => ChatSelection | null;
  getMessages: () => Message[];
  setMessages: (list: Message[]) => void;
  getReply: () => Message | null;
  setReply: (message: Message | null) => void;
  setError: (message: string) => void;
  clearError: () => void;
  getDraft: (jid: string) => string;
  clearDraft: (jid: string) => void;
  setDraft: (jid: string, text: string) => void;
  scheduleDemo: (id: string, jid: string) => void;
  textSender: ReturnType<typeof createTextSender>;
  forgetChat: (jid: string) => void;
}

/** Hosts de medios, adjuntos fallidos y reacciones que cuelgan del controlador. */
export function createConversationActions(options: ActionsOptions) {
  const { native } = options;
  const mediaHost: MediaActionHost = {
    native,
    get chatJid() { return options.getChat()?.jid ?? ''; },
    isCurrent: (jid) => options.getChat()?.jid === jid,
    getMessages: () => options.getMessages(),
    setMessages: (list) => { options.setMessages(list); },
    getReply: () => options.getReply(),
    clearReply: () => { options.setReply(null); },
    getCaption: (jid) => options.getDraft(jid),
    clearDraft: (jid) => { options.clearDraft(jid); },
    dropped: () => {
      const jid = options.getChat()?.jid ?? '';
      if (!jid) return [];
      // Solo el estado antiguo de dobles de prueba (propiedad ausente) no tiene dueño conocido.
      if (mediaUi.droppedChatJid === undefined) return mediaUi.dropped;
      return mediaUi.droppedChatJid === jid ? mediaUi.dropped : [];
    },
    setDropped: (files, jid) => {
      mediaUi.dropped = files;
      mediaUi.droppedChatJid = files.length > 0 ? jid ?? options.getChat()?.jid ?? null : undefined;
    },
    onDroppedCleared: () => { reportActiveChatNow(); },
    scheduleDemo: (id, jid) => options.scheduleDemo(id, jid),
    retriesInBubble: true,
    setDraft: (jid, text) => {
      if (options.getLocked() || !options.getChat()) return;
      options.setDraft(jid, text);
      window.dispatchEvent(new CustomEvent('wa-draft-restored', { detail: { jid } }));
    },
    prepareText: options.textSender.prepareText, enqueue: waEnqueueDropped, inTurn: sendTurn,
    setReply: (message) => { options.setReply(message); },
    setError: (message) => { options.setError(message); },
    ownerFor: (jid) => mediaHostForChat(jid),
    forgetChat: (jid) => options.forgetChat(jid),
  };
  const failedUi = createFailedAttachmentUi(mediaHost, () => options.getLocked());
  const media = createMediaCommands(mediaHost, {
    chatKind: () => options.getChat()?.kind ?? null,
    offline: () => native && !options.isOnline(),
    setError: (message) => { options.setError(message); },
  });
  const reactionHost = {
    native,
    isOnline: () => options.isOnline(),
    isReadOnly: () => options.isReadOnly(),
    chatJid: () => options.getChat()?.jid ?? null,
    isCurrent: (jid: string) => options.getChat()?.jid === jid,
    getMessages: () => options.getMessages(),
    setMessages: (list: Message[]) => { options.setMessages(list); },
    setError: (message: string) => { options.setError(message); },
    clearError: () => { options.clearError(); },
    ownerFor: (jid: string) => reactionHostForChat(jid),
  };
  const reactions = createReactions(reactionHost);
  return { failedUi, media, mediaHost, reactions, reactionHost };
}
