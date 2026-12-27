import {
  waDiscardAttachment, waPickAttachments, waRemoveAttachment, waRetryAttachment,
  waSendDropped, waStar, waClearDropped,
} from '../lib/tauri/wa';
import { attachmentErrorCode } from '../lib/attachment-error';
import { createSendQueue } from './conversation-send-queue';
import type { Attachment, AttachmentErrorCode, AttachmentOrder, ChatKind, Message } from '../types/wa';
import { ATTACHMENT_MAX, planAttachmentSend } from './attachment-send';
import {
  attachmentPickErrorNotice, failedAttachmentsNotice, failedAttachmentError,
  rejectedAttachmentsNotice,
} from './attachment-errors';
import { isReadOnlyKind, reconcileSent, removeMessage, upsertMessage } from './conversation-logic';
import {
  createPendingMediaMessage, demoThumb, forgetLocalPreview, seedLocalPreview, type SendKind,
} from './conversation-media';
import { clientIdFromMessageId } from './conversation-outbox';
import { outgoingFromDraft } from './mentions-state';
import { releaseSend } from './undo-send';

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
  dropped: () => Attachment[];
  setDropped: (files: Attachment[], jid?: string) => void;
  scheduleDemo: (id: string, jid: string) => void;
  /** Los fallos se reintentan desde su burbuja: la bandeja se vacía al pulsar enviar. */
  retriesInBubble?: boolean;
  setDraft?: (jid: string, text: string) => void;
  setReply?: (message: Message) => void;
  /** Crea ya la burbuja del texto y devuelve cómo enviarlo cuando le toque. */
  prepareText?: (jid: string, text: string) => () => unknown;
  /** Entrega el lote entero a la cola de salida de Rust. */
  enqueue?: (batchId: string, items: AttachmentOrder[]) => Promise<void>;
  /** Turno de envío del chat: conserva el orden con textos y otros lotes. */
  inTurn?: <T>(jid: string, task: () => Promise<T> | T) => Promise<T>;
  setError?: (message: string) => void;
  /** Un envío terminó en un chat que ya no está a la vista. */
  forgetChat?: (jid: string) => void;
  /** La bandeja quedó vacía por envío, quita o descarte: toca reavisar el chat activo. */
  onDroppedCleared?: (jid: string) => void;
  /** Controlador que ahora tiene un chat tras intercambiar paneles. */
  ownerFor?: (jid: string) => MediaActionHost | null;
}

/** Burbujas de adjuntos sin confirmar; el historial local aún no las guarda. */
function place(messages: Message[], next: Message): Message[] {
  const current = messages.find((message) => message.id === next.id);
  if (!current) return upsertMessage(messages, next);
  if (current.status !== 'pending' && current.status !== 'failed') return messages;
  // Reintentar vuelve de fallido a pendiente: aquí el estado local manda.
  return messages.map((message) => (message.id === next.id ? next : message));
}

export class AttachmentUploads {
  private items = new Map<string, Message>();
  private retrying = new Set<string>();
  /** Cambia al vaciar (bloqueo o cuenta): corta las colas pendientes. */
  epoch = 0;

  has(id: string): boolean { return this.items.has(id); }
  isRetrying(id: string): boolean { return this.retrying.has(id); }
  setRetrying(id: string, value: boolean): void {
    if (value) this.retrying.add(id);
    else this.retrying.delete(id);
  }
  put(message: Message): void { this.items.set(message.id, message); }
  remove(id: string): void { this.items.delete(id); this.retrying.delete(id); }
  clear(): void { this.epoch += 1; this.items.clear(); this.retrying.clear(); }
  merge(jid: string, messages: Message[]): Message[] {
    let result = messages;
    for (const item of this.items.values()) {
      if (item.chat_jid !== jid) continue;
      const remote = messages.find((message) => message.id === item.id);
      if (remote && remote.status !== 'pending' && remote.status !== 'failed') this.remove(item.id);
      else result = place(result, item);
    }
    return result;
  }
}

export const uploads = new AttachmentUploads();

/** Turnos de envío compartidos por textos y lotes. */
const queue = createSendQueue();
export function sendTurn<T>(jid: string, task: () => Promise<T> | T): Promise<T> {
  void releaseSend(jid);
  return queue(jid, task);
}

const inFlight = new Set<string>();
const flightKey = (file: Attachment): string => `${file.batchId}:${file.index}`;

/** Rust devuelve el lote completo: quita lo que ya se está enviando. */
export function withoutSending(files: Attachment[]): Attachment[] {
  return files.filter((file) => !inFlight.has(flightKey(file)));
}

interface Job { file: Attachment; caption: string | null; mentions: string[]; replyTo: string | null; bubble: Message; clientId: string }

function prepareJobs(jid: string, items: { file: Attachment; caption: string | null }[], reply: Message | null): Job[] {
  return items.map(({ file, caption }, index) => {
    const clientId = crypto.randomUUID();
    const quoted = index === 0 ? reply : null;
    const bubble = createPendingMediaMessage({
      chatJid: jid, kind: file.kind, caption, replyTo: quoted, clientId, file,
      // La fracción conserva el orden de la bandeja y el de los textos pulsados después.
      timestamp: Date.now() / 1000 + index / 10_000,
    });
    if (file.kind === 'image' && file.preview) seedLocalPreview(bubble, file.preview.url);
    const outgoing = caption ? outgoingFromDraft(jid, caption) : null;
    return { file, caption: outgoing?.text ?? caption, mentions: outgoing?.mentions ?? [], replyTo: quoted?.id ?? null, bubble, clientId };
  });
}

function ownerOf(host: MediaActionHost, jid: string): MediaActionHost {
  return host.ownerFor?.(jid) ?? host;
}

function show(host: MediaActionHost, message: Message): void {
  const owner = ownerOf(host, message.chat_jid);
  if (owner.isCurrent(message.chat_jid)) owner.setMessages(place(owner.getMessages(), message));
}

function confirmSent(host: MediaActionHost, bubble: Message, clientId: string, sent: Message): void {
  uploads.remove(bubble.id);
  forgetLocalPreview(bubble);
  const owner = ownerOf(host, bubble.chat_jid);
  if (!owner.isCurrent(bubble.chat_jid)) return owner.forgetChat?.(bubble.chat_jid);
  owner.setMessages(reconcileSent(owner.getMessages(), clientId, sent));
}

function markFailed(host: MediaActionHost, bubble: Message, failure: AttachmentErrorCode | null = null): void {
  const failed: Message = { ...bubble, status: 'failed' };
  if (failure) failed.failure = failure;
  uploads.put(failed);
  show(host, failed);
}

async function sendJob(
  host: MediaActionHost, job: Job, sendFile: typeof waSendDropped, epoch: number,
): Promise<{ ok: boolean; failure: AttachmentErrorCode | null }> {
  const { file, bubble, clientId } = job;
  try {
    const result = await sendFile(file.index, bubble.chat_jid, file.kind, job.caption,
      job.replyTo, clientId, file.batchId);
    if (epoch === uploads.epoch) confirmSent(host, bubble, clientId, result.message);
    return { ok: true, failure: null };
  } catch (error) {
    const failure = attachmentErrorCode(error);
    if (epoch === uploads.epoch) markFailed(host, bubble, failure);
    return { ok: false, failure };
  } finally {
    inFlight.delete(flightKey(file));
  }
}

/** Traspasa el lote a Rust; si no se puede, devuelve bandeja, texto y respuesta. */
async function handOff(
  host: MediaActionHost, jobs: Job[], original: Attachment[], text: string, reply: Message | null,
): Promise<boolean> {
  const first = original[0];
  if (!first || !host.enqueue) return true;
  try {
    await host.enqueue(first.batchId, jobs.map(({ file, bubble, caption, mentions, replyTo, clientId }) => ({
      index: file.index, chatJid: bubble.chat_jid, kind: file.kind, caption, replyTo, clientId,
      ...(mentions.length ? { mentions } : {}),
    })));
    return true;
  } catch {
    const jid = jobs[0]!.bubble.chat_jid;
    for (const { bubble, file } of jobs) {
      uploads.remove(bubble.id);
      forgetLocalPreview(bubble);
      inFlight.delete(flightKey(file));
      const target = ownerOf(host, jid);
      if (target.isCurrent(jid)) target.setMessages(removeMessage(target.getMessages(), bubble.id));
    }
    const target = ownerOf(host, jid);
    if (text && !host.getCaption(jid)) target.setDraft?.(jid, text);
    if (target.isCurrent(jid)) {
      target.setDropped(original, jid);
      if (reply) target.setReply?.(reply);
      target.setError?.('No se pudieron enviar los archivos. Siguen en la bandeja.');
    }
    return false;
  }
}

interface FailedSend {
  attachment: Attachment;
  failure: AttachmentErrorCode | null;
}

/** Sube los archivos uno a uno; bloquear o cambiar de cuenta corta la cola. */
async function sendJobs(
  host: MediaActionHost, jobs: Job[], sendFile: typeof waSendDropped, epoch: number,
): Promise<FailedSend[]> {
  const failed: FailedSend[] = [];
  for (const job of jobs) {
    if (epoch !== uploads.epoch) {
      inFlight.delete(flightKey(job.file));
    } else {
      const result = await sendJob(host, job, sendFile, epoch);
      if (!result.ok) {
        failed.push({
          attachment: { ...job.file, error: failedAttachmentError(job.file.kind, result.failure) },
          failure: result.failure,
        });
      }
    }
  }
  return failed;
}

/** Envía la bandeja en orden: una burbuja por archivo y el texto una sola vez. */
export async function sendDroppedAction(
  host: MediaActionHost, _kind: SendKind, sendFile = waSendDropped,
): Promise<boolean> {
  const jid = host.chatJid;
  const original = host.dropped();
  if (!jid || original.length === 0) return false;
  const text = host.getCaption(jid);
  const reply = host.getReply();
  const plan = planAttachmentSend(original.map((file) => ({ ...file })), text);
  const jobs = prepareJobs(jid, plan.items, reply);
  for (const job of jobs) show(host, job.bubble);
  const sendText = plan.trailingText ? host.prepareText?.(jid, plan.trailingText) : undefined;
  host.clearReply();
  // El texto ya viaja en la burbuja (o sale aparte): no puede quedar también en el borrador.
  host.clearDraft(jid);
  if (host.retriesInBubble) host.setDropped([], jid);
  if (!host.native) {
    for (const job of jobs) host.scheduleDemo(job.bubble.id, jid);
    sendText?.();
    host.onDroppedCleared?.(jid);
    return true;
  }
  const epoch = uploads.epoch;
  for (const job of jobs) {
    inFlight.add(flightKey(job.file));
    uploads.put(job.bubble);
  }
  // Se pide ya, antes de esperar turno: a partir de aquí limpiar la bandeja no les afecta.
  const handedOff = handOff(host, jobs, original, text, reply);
  const upload = async (): Promise<boolean> => {
    if (!(await handedOff)) return false;
    // El lote ya está en la cola de Rust; ahora sí puede cambiar el alcance visible.
    ownerOf(host, jid).onDroppedCleared?.(jid);
    const failed = await sendJobs(host, jobs, sendFile, epoch);
    const files = failed.map((item) => item.attachment);
    const target = ownerOf(host, jid);
    if (!target.retriesInBubble && target.isCurrent(jid) && target.dropped() === original) target.setDropped(files, jid);
    if (epoch === uploads.epoch && target.isCurrent(jid)) {
      const notice = failedAttachmentsNotice(
        failed.map((item) => ({ kind: item.attachment.kind, code: item.failure })), jobs.length,
      );
      if (notice) target.setError?.(notice);
    }
    // Solo audios: el texto es un mensaje aparte con su propio reintento.
    if (epoch === uploads.epoch) await sendText?.();
    return failed.length < jobs.length;
  };
  return host.inTurn ? host.inTurn(jid, upload) : upload();
}

export async function retryAttachmentAction(host: MediaActionHost, message: Message): Promise<void> {
  const clientId = clientIdFromMessageId(message.id);
  if (!clientId || uploads.isRetrying(message.id)) return;
  uploads.setRetrying(message.id, true);
  const pending: Message = { ...message, status: 'pending' };
  delete pending.failure;
  uploads.put(pending);
  show(host, pending);
  try {
    const result = await waRetryAttachment(clientId);
    confirmSent(host, pending, clientId, result.message);
  } catch (error) {
    markFailed(host, pending, attachmentErrorCode(error));
  } finally {
    uploads.setRetrying(message.id, false);
  }
}

/** Ejemplos inventados para probar la bandeja en el navegador. */
export function demoAttachments(kind: SendKind, files: Attachment[]): Attachment[] {
  const index = files.reduce((next, file) => Math.max(next, file.index + 1), 0);
  const names = { image: 'foto-demo.jpg', video: 'video-demo.mp4', audio: 'audio-demo.ogg', document: 'informe-de-ejemplo-con-nombre-largo.pdf' };
  const visual = kind === 'image' || kind === 'video';
  const thumb = { id: `demo-${kind}-${index}`, kind: 'image', media: null, caption: null } as Message;
  const file: Attachment & { duration_s?: number } = {
    batchId: 'demo', index, name: names[kind], kind, size: 186_000 * (index + 1),
    preview: visual ? { url: demoThumb(thumb), mime: 'image/svg+xml' } : null,
    ...(kind === 'video' ? { duration_s: 18 } : {}),
  };
  return [...files, file];
}

export interface MediaCommandContext {
  chatKind: () => ChatKind | null;
  offline: () => boolean;
  setError: (message: string) => void;
}

const OFFLINE_SEND_ERROR = 'Sin conexión. Conéctate a WhatsApp para enviar.';

/** Órdenes de la conversación sobre adjuntos y destacados. */
export function createMediaCommands(host: MediaActionHost, context: MediaCommandContext) {
  const writable = (): boolean => {
    const kind = context.chatKind();
    return kind !== null && !isReadOnlyKind(kind);
  };
  const connected = (): boolean => {
    const offline = context.offline();
    context.setError(offline ? OFFLINE_SEND_ERROR : '');
    return !offline;
  };

  /** Abre el selector y llena la bandeja; nunca envía. */
  async function pick(kind: SendKind): Promise<boolean> {
    const jid = host.chatJid;
    const files = host.dropped();
    if (!writable() || files.length >= ATTACHMENT_MAX) return false;
    if (!host.native) {
      host.setDropped(demoAttachments(kind, files), jid);
      return false;
    }
    context.setError('');
    try {
      const result = await waPickAttachments(kind, files[0]?.batchId ?? null);
      const next = Array.isArray(result?.files) ? result.files : [];
      const rejected = Array.isArray(result?.rejected) ? result.rejected : [];
      const target = ownerOf(host, jid);
      const fail = target.setError ?? context.setError;
      if (target.isCurrent(jid)) {
        const cancelled = next.length === 0 && rejected.length === 0;
        if (!cancelled) target.setDropped(withoutSending(next), jid);
        const selected = typeof result?.selected === 'number' && result.selected > 0
          ? result.selected : next.length + rejected.length;
        const notice = rejectedAttachmentsNotice(rejected, selected);
        if (notice) fail(notice);
      } else if (next[0]) await waClearDropped(undefined, next[0].batchId);
    } catch (error) {
      const target = ownerOf(host, jid);
      if (target.isCurrent(jid)) {
        (target.setError ?? context.setError)(attachmentPickErrorNotice(kind, error) ?? 'No se pudieron adjuntar los archivos.');
      }
    }
    return false;
  }

  function remove(file: Attachment): void {
    const jid = host.chatJid;
    const files = host.dropped();
    if (!files.some((item) => item.index === file.index && item.batchId === file.batchId)) return;
    const next = files.filter((item) => item.index !== file.index);
    host.setDropped(next, jid);
    if (host.native) void waRemoveAttachment(file.batchId, file.index).catch(() => {});
    if (next.length === 0) host.onDroppedCleared?.(jid);
  }

  function send(kind: SendKind): Promise<boolean> {
    if (!writable() || (host.native && !connected())) return Promise.resolve(false);
    return sendDroppedAction(host, kind);
  }

  function retry(message: Message): void {
    if (!host.native || !connected()) return;
    void retryAttachmentAction(host, message);
  }

  function discard(message: Message): void {
    const clientId = clientIdFromMessageId(message.id);
    uploads.remove(message.id);
    forgetLocalPreview(message);
    if (message.caption && !host.getCaption(message.chat_jid)) host.setDraft?.(message.chat_jid, message.caption);
    if (host.isCurrent(message.chat_jid)) host.setMessages(removeMessage(host.getMessages(), message.id));
    if (clientId && host.native) void waDiscardAttachment(clientId, message.chat_jid).catch(() => {});
  }

  function toggleStar(message: Message): void {
    if (!writable() || (host.native && !connected())) return;
    toggleStarAction(host, message);
  }

  return { pick, remove, send, retry, discard, toggleStar };
}

export function toggleStarAction(host: MediaActionHost, message: Message): void {
  const jid = host.chatJid;
  const starred = !message.starred;
  const apply = (target: MediaActionHost, value: boolean): void => {
    target.setMessages(target.getMessages().map((item) =>
      item.id === message.id ? { ...item, starred: value } : item,
    ));
  };
  apply(host, starred);
  if (!host.native) return;
  void waStar(jid, message.id, starred).catch(() => {
    const target = ownerOf(host, jid);
    if (target.isCurrent(jid)) apply(target, message.starred);
  });
}
