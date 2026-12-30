import {
  beginLinkSendWait, claimPendingLinkPreview, clearLinkPreviewDraft, LINK_PREVIEW_SEND_WAIT_MS,
  rememberLinkPreview, takeOutgoingLinkPreview,
} from './link-preview-session';
import { firstLink } from './link-preview-logic';
import type { ChatSelection } from './conversation-bus';
import { isReadOnlyKind, createPendingMessage, upsertMessage } from './conversation-logic';
import type { ConversationOutbox } from './conversation-outbox';
import { mentionDrafts, outgoingFromDraft, takeOutgoingMentions } from './mentions-state';
import { toSendText } from './mentions-compose';
import {
  holdSend, releaseSend, sendClearTimeout, sendNow, sendSetTimeout, undoSendDelay,
  type HoldControl,
} from './undo-send';
import type { Message, OutgoingLinkPreview } from '../types/wa';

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
    const startedAt = sendNow();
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
    const pendingPreview = preview ? null : claimPendingLinkPreview(active.jid, rawText);
    const finishLinkWait = pendingPreview ? beginLinkSendWait(active.jid, startedAt) : null;
    clearLinkPreviewDraft(active.jid);
    if (preview) {
      pending.link = { url: preview.url, domain: preview.domain, title: preview.title, description: preview.description,
        has_thumb: !!preview.thumb, thumb: preview.thumb, width: preview.width, height: preview.height };
      outbox.setLinkPreviewToken(active.jid, pending.id, preview.token);
    }
    if (mentions.length > 0) outbox.setMentions(active.jid, pending.id, mentions);
    outbox.put(pending); const snapshot = outbox.snapshot();
    let cancelled = false;
    let resolvedPreview: OutgoingLinkPreview | null = preview;
    let previewReady: Promise<OutgoingLinkPreview | null> | null = null;
    let armPreviewDeadline: (() => void) | null = null;
    let cancelPreviewWait: (() => void) | null = null;
    if (pendingPreview) {
      let settlePreview!: (value: OutgoingLinkPreview | null) => void;
      previewReady = new Promise<OutgoingLinkPreview | null>((resolve) => { settlePreview = resolve; });
      let settled = false;
      let timer: unknown = null;
      const finish = (value: OutgoingLinkPreview | null, cancelEntry: boolean): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) { sendClearTimeout(timer); timer = null; }
        if (cancelEntry && !pendingPreview.isSettled()) pendingPreview.cancel();
        const url = firstLink(rawText);
        const accepted = value && !cancelled && value.url === url && outbox.isCurrent(snapshot) ? value : null;
        if (accepted) {
          resolvedPreview = accepted;
          pending.link = { url: accepted.url, domain: accepted.domain, title: accepted.title,
            description: accepted.description, has_thumb: !!accepted.thumb, thumb: accepted.thumb,
            width: accepted.width, height: accepted.height };
          outbox.setLinkPreviewToken(active.jid, pending.id, accepted.token);
          const owner = host.ownerFor?.(active.jid) ?? host;
          if (owner.getChat()?.jid === active.jid && owner.getMessages().some((item) => item.id === pending.id)) {
            owner.setMessages(upsertMessage(owner.getMessages(), { ...pending }));
          }
        }
        settlePreview(accepted);
      };
      armPreviewDeadline = () => {
        if (settled || timer !== null) return;
        const remaining = Math.max(0, startedAt + LINK_PREVIEW_SEND_WAIT_MS - sendNow());
        timer = sendSetTimeout(() => { finish(null, true); }, remaining);
      };
      cancelPreviewWait = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) { sendClearTimeout(timer); timer = null; }
        if (!pendingPreview.isSettled()) pendingPreview.cancel();
        settlePreview(null);
      };
      void pendingPreview.promise.then((result) => { finish(result, false); });
    }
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
        cancelled = true; cancelPreviewWait?.(); finishLinkWait?.();
        if (held) held.remove(active.jid, pending.id);
        outbox.put({ ...pending, status: 'failed' });
        if (host.getChat()?.jid === active.jid) host.setActionError('No se pudieron cargar los mensajes recientes. El mensaje se conservó para reintentar.');
        return;
      }
    }
    host.setActionError(''); host.setMessages(upsertMessage(host.getMessages(), pending));
    if (!held) host.clearDraft(active.jid);
    host.clearReply();
    if (!host.native) {
      cancelled = true; cancelPreviewWait?.(); finishLinkWait?.();
      outbox.put({ ...pending, status: 'sent' }); host.scheduleDemo(pending.id, active.jid); return;
    }
    host.setTyping(active.jid);
    const deliver = (control?: HoldControl) => new Promise<void>((resolve) => {
      const queued = host.inTurn(pending.chat_jid, async () => {
        if (control?.cancelled || cancelled || !outbox.isCurrent(snapshot)) {
          finishLinkWait?.(); resolve(); return undefined;
        }
        if (previewReady) {
          armPreviewDeadline?.();
          await previewReady;
          if (control?.cancelled || cancelled || !outbox.isCurrent(snapshot)) {
            finishLinkWait?.(); resolve(); return undefined;
          }
        }
        const owner = host.ownerFor?.(pending.chat_jid) ?? host;
        const flight = owner.sendQueued(pending);
        finishLinkWait?.();
        if (held) held.remove(active.jid, pending.id);
        resolve();
        return flight;
      });
      void queued.catch(() => { finishLinkWait?.(); resolve(); });
    });
    if (!held) { void deliver(); return; }
    holdSend(active.jid, seconds, deliver, () => {
      cancelled = true;
      cancelPreviewWait?.(); finishLinkWait?.();
      const owner = host.ownerFor?.(active.jid) ?? host;
      outbox.remove(active.jid, pending.id);
      if (owner.getChat()?.jid === active.jid) {
        owner.setMessages(owner.getMessages().filter((message) => message.id !== pending.id));
        if (reply && !owner.getReply()) owner.hold?.setReply(reply);
      }
      if (resolvedPreview) rememberLinkPreview(active.jid, resolvedPreview.url, resolvedPreview);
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
