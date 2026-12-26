import type { ChatSelection } from './conversation-bus';
import { isReadOnlyKind, createPendingMessage, upsertMessage } from './conversation-logic';
import type { ConversationOutbox } from './conversation-outbox';
import { outgoingFromDraft, takeOutgoingMentions } from './mentions-state';
import type { Message } from '../types/wa';

export interface TextSenderHost {
  native: boolean;
  outbox: ConversationOutbox;
  getChat: () => ChatSelection | null;
  getReply: () => Message | null;
  clearReply: () => void;
  getMessages: () => Message[];
  setMessages: (messages: Message[]) => void;
  isHistorical: () => boolean;
  recent: () => Promise<void>;
  isLoadError: () => boolean;
  setActionError: (message: string) => void;
  clearDraft: (jid: string) => void;
  setTyping: (jid: string) => void;
  scheduleDemo: (id: string, jid: string) => void;
  sendQueued: (message: Message) => Promise<void>;
  inTurn: <T>(jid: string, task: () => Promise<T> | T) => Promise<T>;
}

/** Envío de textos y pies sin archivo; las menciones viajan con su mensaje. */
export function createTextSender(host: TextSenderHost) {
  const { outbox } = host;

  async function send(rawText: string, knownMentions?: readonly string[]): Promise<void> {
    const active = host.getChat();
    if (!active || isReadOnlyKind(active.kind) || !rawText.trim()) return;
    const taken = takeOutgoingMentions(active.jid, rawText);
    const mentions = knownMentions ?? taken;
    const pending = createPendingMessage({ chatJid: active.jid, text: rawText, replyTo: host.getReply(),
      clientId: crypto.randomUUID(), timestamp: Date.now() / 1000 });
    if (mentions.length > 0) outbox.setMentions(active.jid, pending.id, mentions);
    outbox.put(pending); const snapshot = outbox.snapshot();
    if (host.isHistorical()) {
      await host.recent(); if (!outbox.isCurrent(snapshot)) return;
      if (host.isHistorical() || host.getChat()?.jid !== active.jid || host.isLoadError()) {
        outbox.put({ ...pending, status: 'failed' });
        if (host.getChat()?.jid === active.jid) host.setActionError('No se pudieron cargar los mensajes recientes. El mensaje se conservó para reintentar.');
        return;
      }
    }
    host.setActionError(''); host.setMessages(upsertMessage(host.getMessages(), pending));
    host.clearDraft(active.jid); host.clearReply();
    if (!host.native) { outbox.put({ ...pending, status: 'sent' }); host.scheduleDemo(pending.id, active.jid); return; }
    host.setTyping(active.jid);
    void host.inTurn(pending.chat_jid, () => (outbox.isCurrent(snapshot) ? host.sendQueued(pending) : undefined));
  }

  /** Texto de una bandeja sin archivo que admita pie: sale aparte, en el mismo chat. */
  function prepareText(jid: string, displayText: string): () => Promise<void> | void {
    const sent = outgoingFromDraft(jid, displayText);
    const pending = createPendingMessage({ chatJid: jid, text: sent.text, replyTo: null,
      clientId: crypto.randomUUID(), timestamp: Date.now() / 1000 });
    if (sent.mentions.length > 0) outbox.setMentions(jid, pending.id, sent.mentions);
    outbox.put(pending);
    if (host.getChat()?.jid === jid) host.setMessages(upsertMessage(host.getMessages(), pending));
    // Ya se ejecuta dentro del turno del lote: no se vuelve a encolar.
    if (host.native) return () => host.sendQueued(pending);
    return () => { outbox.put({ ...pending, status: 'sent' }); host.scheduleDemo(pending.id, jid); };
  }

  return { send, prepareText };
}
