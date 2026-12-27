import { clearLinkPreviewDraft, rememberLinkPreview, takeOutgoingLinkPreview } from './link-preview-session';
import type { ChatSelection } from './conversation-bus';
import { isReadOnlyKind, createPendingMessage, upsertMessage } from './conversation-logic';
import type { ConversationOutbox } from './conversation-outbox';
import { mentionDrafts, outgoingFromDraft, takeOutgoingMentions } from './mentions-state';
import { toSendText } from './mentions-compose';
import { holdSend, releaseSend, undoSendDelay, type HoldControl } from './undo-send';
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
  /** Controlador que ahora tiene un chat (los paneles se pueden intercambiar). */
  ownerFor?: (jid: string) => TextSenderHost | null;
  hold?: {
    text: (jid: string) => string;
    add: (jid: string, id: string, text: string) => void;
    remove: (jid: string, id: string) => void;
    restore: (jid: string, id: string) => void;
    setReply: (message: Message) => void;
  };
  inTurn: <T>(jid: string, task: () => Promise<T> | T) => Promise<T>;
}

/** Envío de textos y pies sin archivo; las menciones viajan con su mensaje. */
export function createTextSender(host: TextSenderHost) {
  const { outbox } = host;

  async function send(rawText: string, knownMentions?: readonly string[]): Promise<void> {
    const active = host.getChat();
    if (!active || isReadOnlyKind(active.kind) || !rawText.trim()) return;
    void releaseSend(active.jid);
    const typed = host.hold?.text(active.jid) ?? '';
    const display = toSendText(typed, mentionDrafts.load(active.jid, typed)).text === rawText ? typed : rawText;
    const entries = mentionDrafts.load(active.jid, display);
    const reply = host.getReply();
    const taken = takeOutgoingMentions(active.jid, rawText);
    const mentions = knownMentions ?? taken;
    const pending = createPendingMessage({ chatJid: active.jid, text: rawText, replyTo: reply,
      clientId: crypto.randomUUID(), timestamp: Date.now() / 1000 });
    const preview = takeOutgoingLinkPreview(active.jid, rawText);
    clearLinkPreviewDraft(active.jid);
    if (preview) {
      pending.link = { url: preview.url, domain: preview.domain, title: preview.title, description: preview.description,
        has_thumb: !!preview.thumb, thumb: preview.thumb, width: preview.width, height: preview.height };
      outbox.setLinkPreviewToken(active.jid, pending.id, preview.token);
    }
    if (mentions.length > 0) outbox.setMentions(active.jid, pending.id, mentions);
    outbox.put(pending); const snapshot = outbox.snapshot();
    const hold = host.native ? host.hold : undefined;
    const seconds = hold ? undoSendDelay() : 0;
    const held = hold && seconds > 0 ? hold : undefined;
    if (held) {
      mentionDrafts.save(active.jid, display, entries);
      held.add(active.jid, pending.id, display);
      // Retén en el borrador antes de cualquier espera (historial, cola o caída).
      host.clearDraft(active.jid);
    }
    if (host.isHistorical()) {
      let failed = false;
      try { await host.recent(); } catch { failed = true; }
      if (!outbox.isCurrent(snapshot)) return;
      if (failed || host.isHistorical() || host.getChat()?.jid !== active.jid || host.isLoadError()) {
        if (held) held.remove(active.jid, pending.id);
        outbox.put({ ...pending, status: 'failed' });
        if (host.getChat()?.jid === active.jid) host.setActionError('No se pudieron cargar los mensajes recientes. El mensaje se conservó para reintentar.');
        return;
      }
    }
    host.setActionError(''); host.setMessages(upsertMessage(host.getMessages(), pending));
    if (!held) host.clearDraft(active.jid);
    host.clearReply();
    if (!host.native) { outbox.put({ ...pending, status: 'sent' }); host.scheduleDemo(pending.id, active.jid); return; }
    host.setTyping(active.jid);
    const deliver = (control?: HoldControl) => new Promise<void>((resolve) => {
      const queued = host.inTurn(pending.chat_jid, () => {
        if (control?.cancelled || !outbox.isCurrent(snapshot)) { resolve(); return undefined; }
        const owner = host.ownerFor?.(pending.chat_jid) ?? host;
        const flight = owner.sendQueued(pending);
        if (held) held.remove(active.jid, pending.id);
        resolve();
        return flight;
      });
      void queued.catch(() => resolve());
    });
    if (!held) { void deliver(); return; }
    holdSend(active.jid, seconds, deliver, () => {
      const owner = host.ownerFor?.(active.jid) ?? host;
      outbox.remove(active.jid, pending.id);
      if (owner.getChat()?.jid === active.jid) {
        owner.setMessages(owner.getMessages().filter((message) => message.id !== pending.id));
        if (reply && !owner.getReply()) owner.hold?.setReply(reply);
      }
      if (preview) rememberLinkPreview(active.jid, preview.url, preview);
      owner.hold?.restore(active.jid, pending.id);
      window.dispatchEvent(new CustomEvent('wa-draft-restored', { detail: { replace: true, jid: active.jid } }));
    });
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
    if (host.native) return () => (host.ownerFor?.(jid) ?? host).sendQueued(pending);
    return () => { outbox.put({ ...pending, status: 'sent' }); host.scheduleDemo(pending.id, jid); };
  }

  return { send, prepareText };
}
