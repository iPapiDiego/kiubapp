import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { waDiscardAttachment } from '../lib/tauri/wa';
import { waFailedAttachments } from '../lib/tauri/wa-failed-attachments';
import type { FailedAttachment } from '../types/failed-attachments';
import type { Message, MessageStatusEvent } from '../types/wa';
import { messageIdForClient } from './conversation-logic';
import { createPendingMediaMessage } from './conversation-media';
import { uploads, type MediaActionHost } from './conversation-media-actions';
import { FailedRecovery } from './failed-attachment-recovery';

const MEDIA: readonly string[] = ['image', 'video', 'audio', 'document'];

/** Reconstruye una burbuja sin revelar la ruta privada. */
export function recoveredAttachmentMessage(item: FailedAttachment) {
  const bubble = createPendingMediaMessage({
    chatJid: item.chat_jid, kind: item.kind, caption: item.caption, replyTo: null,
    clientId: item.client_id, timestamp: item.created_at,
    file: { batchId: 'recovered', index: 0, name: item.name, kind: item.kind, size: item.size, preview: null },
  });
  if (item.reply_to) bubble.quoted = { id: item.reply_to, sender_name: '', preview: 'Mensaje' };
  return { ...bubble, status: 'failed' as const };
}

/** Recuperación de burbujas y avisos, ligada al ciclo de vida del controlador. */
export function createFailedAttachmentUi(
  host: MediaActionHost, locked: () => boolean, load = waFailedAttachments,
) {
  const recovery = new FailedRecovery<FailedAttachment>({
    load,
    isCurrent: host.isCurrent,
    locked,
    apply: (jid, records) => {
      const existing = host.getMessages();
      for (const item of records) {
        const id = messageIdForClient(item.client_id);
        const prior = existing.find((message) => message.id === id);
        if (prior && prior.status !== 'pending' && prior.status !== 'failed') {
          void waDiscardAttachment(item.client_id, jid).catch(() => {});
          continue;
        }
        // La burbuja que ya está en memoria conserva su pie y su vista previa.
        if (uploads.has(id)) continue;
        uploads.put({ ...(prior ?? recoveredAttachmentMessage(item)), status: 'failed' });
      }
      host.setMessages(uploads.merge(jid, existing));
    },
  });
  let unlisten: UnlistenFn | undefined;
  let stopped = false;
  return {
    open: (jid: string) => { if (host.native) void recovery.open(jid); },
    invalidate: () => recovery.invalidate(),
    /** Un envío que falló sin burbuja propia (p. ej. tras desbloquear) recupera Reintentar. */
    upsert: (message: Message) => {
      if (message.from_me && message.status === 'failed' && MEDIA.includes(message.kind)
        && !uploads.has(message.id) && host.isCurrent(message.chat_jid) && !locked()) {
        void recovery.open(message.chat_jid);
      }
    },
    status: (event: MessageStatusEvent) => {
      if (!['sent', 'delivered', 'read'].includes(event.status)) return;
      for (const id of event.ids) {
        if (!uploads.has(id)) continue;
        const hex = id.toLowerCase();
        if (!/^[0-9a-f]{32}$/.test(hex)) continue;
        const client = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        uploads.remove(id);
        void waDiscardAttachment(client, event.chat_jid).catch(() => {});
      }
    },
    start: () => {
      if (!host.native) return;
      void listen<string>('wa://failed-attachment-storage', ({ payload }) => {
        if (!locked() && typeof payload === 'string') host.setError?.(payload);
      }).then((fn) => { if (stopped) fn(); else unlisten = fn; }).catch(() => {});
    },
    stop: () => { stopped = true; recovery.invalidate(); unlisten?.(); },
  };
}
