import { untrack } from 'svelte';
import type { WaStatusItem } from '../types/wa';
import { accountGeneration, revokeObjectUrl } from './account-reset';
import { requestStatusMedia, type StatusMediaRequest } from './f5-data';
import type { StatusContentPhase } from './status-logic';

/** Datos reactivos que el visor presta al controlador de medios de un estado. */
export interface StatusMediaHost {
  native: boolean;
  appLocked: () => boolean;
  viewerActive: () => boolean;
  groupJid: () => string | null;
  item: () => WaStatusItem | null;
  items: () => WaStatusItem[];
  activeIndex: () => number;
  slideKey: () => string;
}

/**
 * Carga de foto o vídeo de un estado: miniatura y original en paralelo, precarga
 * del siguiente, reintento y limpieza al bloquear o cambiar de diapositiva.
 */
export function createStatusMedia(host: StatusMediaHost) {
  let mediaUrl = $state<string | null>(null);
  let mediaThumb = $state<string | null>(null);
  let mediaPhase = $state<StatusContentPhase>('loading');
  let mediaKey = $state('');
  let retryTicket = $state(0);
  let videoDuration = $state(0);
  let videoTime = $state(0);
  let mediaRequestKey = '';
  let lastMediaUrl: string | null = null;
  let preloadKey = '';
  const mediaRequests = new Map<string, StatusMediaRequest>();

  function statusMediaRequest(jid: string, id: string): StatusMediaRequest {
    const key = `${jid}:${id}`;
    const cached = mediaRequests.get(key);
    if (cached) return cached;
    const request = requestStatusMedia(jid, id);
    mediaRequests.set(key, request);
    return request;
  }

  function clearVisual(): void {
    mediaKey = '';
    mediaPhase = 'loading';
    mediaUrl = null;
    mediaThumb = null;
    videoDuration = 0;
    videoTime = 0;
    revokeObjectUrl(lastMediaUrl);
    lastMediaUrl = null;
  }

  function markReady(key: string): void {
    if (!key || key !== host.slideKey()) return;
    mediaKey = key;
    mediaPhase = 'ready';
  }

  function markError(key: string): void {
    if (!key || key !== host.slideKey()) return;
    mediaKey = key;
    mediaPhase = 'error';
  }

  function retry(): void {
    const jid = host.groupJid();
    const item = host.item();
    if (!jid || !item) return;
    const key = `${jid}:${item.id}`;
    mediaRequests.delete(key);
    mediaRequestKey = '';
    mediaKey = key;
    mediaPhase = 'loading';
    retryTicket += 1;
  }

  function resetClock(): void {
    videoTime = 0;
    videoDuration = 0;
  }

  function markVideoDuration(key: string, ms: number): void {
    if (key !== host.slideKey() || !Number.isFinite(ms) || ms <= 0) return;
    videoDuration = ms;
  }

  function markVideoTime(key: string, ms: number): void {
    if (key !== host.slideKey() || !Number.isFinite(ms) || ms < 0) return;
    videoTime = ms;
  }

  function syncMedia(): (() => void) | void {
    const jid = host.groupJid();
    const item = host.item();
    const allowed = host.viewerActive();
    const lockedApp = host.appLocked();
    void retryTicket;
    const hasMedia = Boolean(jid && item && (item.kind === 'image' || item.kind === 'video'));
    if (lockedApp) {
      mediaRequestKey = '';
      clearVisual();
      return;
    }
    if (!hasMedia || !jid || !item) {
      if (mediaRequestKey !== '') {
        mediaRequestKey = '';
        clearVisual();
      }
      return;
    }
    const key = `${jid}:${item.id}`;
    if (key !== mediaRequestKey) {
      mediaRequestKey = key;
      mediaKey = key;
      mediaPhase = 'loading';
      mediaUrl = null;
      mediaThumb = null;
      videoDuration = 0;
      videoTime = 0;
      revokeObjectUrl(lastMediaUrl);
      lastMediaUrl = null;
    }
    if (!allowed) return;
    const phase = untrack(() => mediaPhase);
    if (phase === 'ready' || phase === 'error') return;
    if (!host.native) {
      mediaPhase = 'ready';
      return;
    }
    let active = true;
    const generation = accountGeneration();
    const request = statusMediaRequest(jid, item.id);
    void request.thumb.then((png) => {
      if (!active || generation !== accountGeneration() || mediaRequestKey !== key) return;
      if (png) mediaThumb = png;
    });
    void request.source.then((url) => {
      if (!active || generation !== accountGeneration() || mediaRequestKey !== key) return;
      if (!url) {
        mediaPhase = 'error';
        return;
      }
      lastMediaUrl = url;
      mediaUrl = url;
    });
    return () => {
      active = false;
    };
  }

  function syncPreload(contentPhase: StatusContentPhase): void {
    const jid = host.groupJid();
    const item = host.item();
    if (!host.native || !host.viewerActive() || !jid || !item) return;
    if (contentPhase !== 'ready') return;
    const next = host.items()[host.activeIndex() + 1];
    if (!next || (next.kind !== 'image' && next.kind !== 'video')) return;
    const key = `${jid}:${next.id}`;
    if (preloadKey === key) return;
    preloadKey = key;
    statusMediaRequest(jid, next.id);
  }

  function reset(): void {
    mediaRequestKey = '';
    preloadKey = '';
    mediaKey = '';
    mediaPhase = 'loading';
    mediaUrl = null;
    mediaThumb = null;
    videoDuration = 0;
    videoTime = 0;
    mediaRequests.clear();
    revokeObjectUrl(lastMediaUrl);
    lastMediaUrl = null;
  }

  function clearRequests(): void {
    mediaRequests.clear();
  }

  function dispose(): void {
    mediaRequestKey = '';
    preloadKey = '';
    mediaRequests.clear();
    revokeObjectUrl(lastMediaUrl);
    lastMediaUrl = null;
  }

  return {
    get url() { return mediaUrl; },
    get thumb() { return mediaThumb; },
    get phase() { return mediaPhase; },
    get phaseKey() { return mediaKey; },
    get videoDuration() { return videoDuration; },
    get videoTime() { return videoTime; },
    markReady,
    markError,
    retry,
    resetClock,
    markVideoDuration,
    markVideoTime,
    syncMedia,
    syncPreload,
    reset,
    clearRequests,
    dispose,
  };
}
