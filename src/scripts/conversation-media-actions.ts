import { waPickAndSend, waSendDropped, waStar } from '../lib/tauri/wa';
import type { Message } from '../types/wa';
import {
  applyStatusEvent, reconcileSent, removeMessage, upsertMessage,
} from './conversation-logic';
import { createPendingMediaMessage, type SendKind } from './conversation-media';

export interface MediaActionHost {
  native: boolean;
  chatJid: string;
  isCurrent: (jid: string) => boolean;
  getMessages: () => Message[];
  setMessages: (messages: Message[]) => void;
  getReply: () => Message | null;
  clearReply: () => void;
  getCaption: (jid: string) => string;
  clearDraft: (jid: string) => void;
  dropped: () => number;
  setDropped: (count: number) => void;
  scheduleDemo: (id: string, jid: string) => void;
}

export async function sendMediaAction(
  host: MediaActionHost,
  kind: SendKind,
): Promise<boolean> {
  const jid = host.chatJid;
  const caption = host.getCaption(jid).trim() || null;
  const reply = host.getReply();
  const replyId = reply?.id ?? null;
  const clientId = crypto.randomUUID();
  const pending = createPendingMediaMessage({
    chatJid: jid,
    kind,
    caption,
    replyTo: reply,
    clientId,
    timestamp: Math.floor(Date.now() / 1000),
  });
  host.setMessages(upsertMessage(host.getMessages(), pending));
  if (!host.native) {
    host.scheduleDemo(pending.id, jid);
    host.clearDraft(jid);
    if (host.isCurrent(jid)) host.clearReply();
    return true;
  }
  try {
    const result = await waPickAndSend(jid, kind, caption, replyId, clientId);
    if (!result) {
      if (host.isCurrent(jid)) host.setMessages(removeMessage(host.getMessages(), pending.id));
      return false;
    }
    if (!host.isCurrent(jid)) return false;
    host.setMessages(reconcileSent(host.getMessages(), clientId, result.message));
    host.clearDraft(jid);
    host.clearReply();
    return true;
  } catch {
    if (host.isCurrent(jid)) {
      host.setMessages(applyStatusEvent(host.getMessages(), {
        ids: [pending.id], status: 'failed',
      }));
    }
    return false;
  }
}

export async function sendDroppedAction(
  host: MediaActionHost,
  kind: SendKind,
): Promise<boolean> {
  const jid = host.chatJid;
  const count = host.dropped();
  if (!host.native || !jid || count <= 0) return false;
  const caption = host.getCaption(jid).trim() || null;
  const replyId = host.getReply()?.id ?? null;
  host.setDropped(0);
  let sent = 0;
  for (let index = 0; index < count; index += 1) {
    try {
      const result = await waSendDropped(
        index, jid, kind, caption, replyId, crypto.randomUUID(),
      );
      if (host.isCurrent(jid)) host.setMessages(upsertMessage(host.getMessages(), result.message));
      sent += 1;
    } catch {
      // Archivo inválido o caducado: se omite y se mantiene el resto.
    }
  }
  if (sent > 0) {
    host.clearDraft(jid);
    if (host.isCurrent(jid)) host.clearReply();
  }
  return sent > 0;
}

export function toggleStarAction(host: MediaActionHost, message: Message): void {
  const jid = host.chatJid;
  const starred = !message.starred;
  const apply = (value: boolean): void => {
    host.setMessages(host.getMessages().map((item) =>
      item.id === message.id ? { ...item, starred: value } : item,
    ));
  };
  apply(starred);
  if (!host.native) return;
  void waStar(jid, message.id, starred).catch(() => {
    if (host.isCurrent(jid)) apply(message.starred);
  });
}
