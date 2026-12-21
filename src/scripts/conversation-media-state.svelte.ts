import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { waClearDropped } from '../lib/tauri/wa';
import type { DroppedFile, MediaProgressEvent, MediaSource } from '../types/wa';
import { progressFromEvent, type MediaProgress } from './conversation-media';

export interface ViewerState {
  url: string;
  mime: string;
  alt: string;
}

/** Estado multimedia compartido entre burbujas, visor y compositor. */
export const mediaUi = $state({
  progress: {} as Record<string, MediaProgress>,
  viewer: null as ViewerState | null,
  dropped: [] as DroppedFile[],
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
  mediaUi.viewer = null;
  clearDropped();
}

export function clearDropped(): void {
  const batchId = mediaUi.dropped[0]?.batchId;
  mediaUi.dropped = [];
  mediaUi.dragging = false;
  if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
}

export function openViewer(source: MediaSource, alt: string): void {
  mediaUi.viewer = { url: source.url, mime: source.mime, alt };
}

export function closeViewer(): void {
  mediaUi.viewer = null;
}

/** Escucha progreso de descarga y archivos soltados (solo Tauri). */
export function startMediaEvents(native: boolean, canDrop: () => boolean): () => void {
  if (!native) return () => {};
  let disposed = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const listeners: UnlistenFn[] = [];
  const addListener = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  void Promise.all([
    listen<MediaProgressEvent>('wa://media-progress', ({ payload }) => updateMediaProgress(payload)),
    listen<boolean>('wa://drag-state', ({ payload }) => {
      mediaUi.dragging = payload === true && canDrop();
    }),
    listen<{ files?: DroppedFile[] }>('wa://files-dropped', ({ payload }) => {
      mediaUi.dragging = false;
      if (!canDrop()) {
        const batchId = payload?.files?.[0]?.batchId;
        if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
        return;
      }
      mediaUi.dropped = Array.isArray(payload?.files) ? payload.files : [];
      if (expiry) clearTimeout(expiry);
      const batchId = mediaUi.dropped[0]?.batchId;
      if (batchId) expiry = setTimeout(() => {
        if (mediaUi.dropped[0]?.batchId === batchId) clearDropped();
      }, 120_000);
    }),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => {});
  return () => {
    disposed = true;
    if (expiry) clearTimeout(expiry);
    listeners.forEach((unlisten) => unlisten());
  };
}
