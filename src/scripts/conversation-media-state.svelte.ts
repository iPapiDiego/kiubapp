import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { waClearDropped } from '../lib/tauri/wa';
import type { Attachment, AttachmentRejected, MediaProgressEvent, MediaSource } from '../types/wa';
import { withoutSending } from './conversation-media-actions';
import { progressFromEvent, type MediaProgress } from './conversation-media';
import { notifyPhoneRequest } from './conversation-media-retry';

export interface ViewerState {
  url: string;
  mime: string;
  alt: string;
  /** Tamaño mínimo del visor: el de la caja de la imagen en la burbuja. */
  minWidth?: number;
  minHeight?: number;
}

/** Estado multimedia compartido entre burbujas, visor y compositor. */
export const mediaUi = $state({
  progress: {} as Record<string, MediaProgress>,
  retrying: {} as Record<string, boolean>,
  viewer: null as ViewerState | null,
  /** Bandeja de adjuntos en espera de la flecha o Intro. */
  dropped: [] as Attachment[],
  dragging: false,
});

export function updateMediaProgress(event: MediaProgressEvent): void {
  if (!event || typeof event.message_id !== 'string') return;
  const progress = progressFromEvent(Number(event.received), Number(event.total));
  mediaUi.progress = { ...mediaUi.progress, [event.message_id]: progress };
}

export function clearMediaProgress(messageId: string): void {
  if (!(messageId in mediaUi.progress)) return;
  const next = { ...mediaUi.progress };
  delete next[messageId];
  mediaUi.progress = next;
}

export function clearMediaUi(): void {
  mediaUi.progress = {};
  mediaUi.retrying = {};
  mediaUi.viewer = null;
  clearDropped();
}

export function clearDropped(): void {
  const batchId = mediaUi.dropped[0]?.batchId;
  mediaUi.dropped = [];
  mediaUi.dragging = false;
  if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
}

export function openViewer(
  source: MediaSource,
  alt: string,
  minSize?: { width: number; height: number },
): void {
  mediaUi.viewer = {
    url: source.url,
    mime: source.mime,
    alt,
    ...(minSize ? { minWidth: minSize.width, minHeight: minSize.height } : {}),
  };
}

export function closeViewer(): void {
  mediaUi.viewer = null;
}

/** Escucha progreso de descarga y archivos soltados (solo Tauri). */
export function startMediaEvents(
  native: boolean, canDrop: () => boolean, currentChat: () => string | null = () => null,
  onRejected?: (rejected: AttachmentRejected[], selected: number) => void,
): () => void {
  if (!native) return () => {};
  let disposed = false;
  const listeners: UnlistenFn[] = [];
  const addListener = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  void Promise.all([
    listen<MediaProgressEvent>('wa://media-progress', ({ payload }) => updateMediaProgress(payload)),
    listen<{ chat_jid: string; message_id: string }>('wa://media-retry', ({ payload }) => {
      if (typeof payload?.chat_jid === 'string' && typeof payload.message_id === 'string') {
        mediaUi.retrying = { ...mediaUi.retrying, [`${payload.chat_jid}:${payload.message_id}`]: true };
        notifyPhoneRequest(`${payload.chat_jid}:${payload.message_id}`);
      }
    }),
    listen<boolean>('wa://drag-state', ({ payload }) => {
      mediaUi.dragging = payload === true && canDrop();
    }),
    listen<{
      files?: Attachment[]; chatJid?: string; rejected?: AttachmentRejected[]; selected?: number;
    }>('wa://files-dropped', ({ payload }) => {
      mediaUi.dragging = false;
      // El lote pertenece al chat donde se soltó: en otro no puede aparecer.
      const elsewhere = !!payload?.chatJid && payload.chatJid !== currentChat();
      if (elsewhere || !canDrop()) {
        const batchId = payload?.files?.[0]?.batchId;
        if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
        return;
      }
      // Llega el lote completo; la bandeja no caduca mientras está a la vista.
      mediaUi.dropped = withoutSending(Array.isArray(payload?.files) ? payload.files : []);
      const rejected = Array.isArray(payload?.rejected) ? payload.rejected : [];
      if (rejected.length > 0) {
        const selected = typeof payload?.selected === 'number' ? payload.selected : rejected.length;
        onRejected?.(rejected, selected);
      }
    }),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => {});
  return () => {
    disposed = true;
    listeners.forEach((unlisten) => unlisten());
  };
}
