import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { MediaProgressEvent, MediaSource } from '../types/wa';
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
  dropped: 0,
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
  mediaUi.dropped = 0;
}

export function openViewer(source: MediaSource, alt: string): void {
  mediaUi.viewer = { url: source.url, mime: source.mime, alt };
}

export function closeViewer(): void {
  mediaUi.viewer = null;
}

/** Escucha progreso de descarga y archivos soltados (solo Tauri). */
export function startMediaEvents(native: boolean): () => void {
  if (!native) return () => {};
  let disposed = false;
  const listeners: UnlistenFn[] = [];
  const addListener = (fn: UnlistenFn): void => {
    if (disposed) fn();
    else listeners.push(fn);
  };
  void Promise.all([
    listen<MediaProgressEvent>('wa://media-progress', ({ payload }) => updateMediaProgress(payload)),
    listen<{ count?: number }>('wa://files-dropped', ({ payload }) => {
      const count = Number(payload?.count);
      mediaUi.dropped = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    }),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => {});
  return () => {
    disposed = true;
    listeners.forEach((unlisten) => unlisten());
  };
}
