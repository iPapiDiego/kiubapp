import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { waClearDropped } from '../lib/tauri/wa';
import type {
  Attachment, AttachmentRejected, DragStateEvent, DropRejectedEvent, DropRejectedReason,
  MediaProgressEvent, MediaSource,
} from '../types/wa';
import { waSetDropTarget } from '../lib/tauri/wa';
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

interface MediaUiState {
  progress: Record<string, MediaProgress>;
  retrying: Record<string, boolean>;
  viewer: ViewerState | null;
  /** Bandeja de adjuntos en espera de la flecha o Intro. */
  dropped: Attachment[];
  /** Chat dueño del lote visible; ausente/null con archivos = sin dueño. */
  droppedChatJid?: string | null;
  dragging: boolean;
  /** Panel que debe mostrar la capa al arrastrar; ausente = comportamiento de un panel. */
  dragChatJid?: string | null;
}

/** Estado multimedia compartido entre burbujas, visor y compositor. */
export const mediaUi = $state<MediaUiState>({
  progress: {},
  retrying: {},
  viewer: null,
  dropped: [],
  droppedChatJid: undefined,
  dragging: false,
});

/** Adjuntos en espera solo si pertenecen al chat indicado. */
export function droppedFor(jid: string | null | undefined): Attachment[] {
  if (!jid) return [];
  return mediaUi.droppedChatJid === jid ? mediaUi.dropped : [];
}

/** Guarda la bandeja con su chat dueño; una bandeja vacía no tiene dueño. */
export function setDroppedFor(jid: string | null | undefined, files: Attachment[]): void {
  mediaUi.dropped = files;
  mediaUi.droppedChatJid = files.length > 0 ? jid ?? null : undefined;
}

function notifyDroppedCleared(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('wa-media-dropped-cleared'));
  }
}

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

export function clearMediaUi(preserveDroppedFor?: string | null): void {
  mediaUi.progress = {};
  mediaUi.retrying = {};
  mediaUi.viewer = null;
  if (preserveDroppedFor && mediaUi.dropped.length > 0
    && mediaUi.droppedChatJid === preserveDroppedFor) {
    mediaUi.dragging = false;
    return;
  }
  clearDropped(undefined, false);
}

/** Descarta el lote; con `jid`, solo si ese chat es su dueño. */
export function clearDropped(jid?: string | null, notify = true): void {
  const owner = mediaUi.droppedChatJid;
  if (jid && owner !== undefined && owner !== jid) return;
  const had = mediaUi.dropped.length > 0;
  const batchId = mediaUi.dropped[0]?.batchId;
  mediaUi.dropped = [];
  mediaUi.droppedChatJid = undefined;
  mediaUi.dragging = false;
  if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
  if (had && notify) notifyDroppedCleared();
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

export interface MediaDropTarget {
  canDrop(): boolean;
  onRejected?: (rejected: AttachmentRejected[], selected: number) => void;
}

export interface DragPanelHit {
  side: 'left' | 'right';
  chatJid: string;
  canDrop: boolean;
}

/** Resolución del panel bajo el puntero y aviso de soltado rechazado. */
export interface MediaDragHandlers {
  singlePanel: () => boolean;
  panelAt: (x: number, y: number) => DragPanelHit | null;
  activate: (side: 'left' | 'right') => void;
  onDropRejected: (reason: DropRejectedReason, chatJid: string | null) => void;
  /** Mientras el modo de dos paneles no esté confirmado no se acepta nada. */
  blocked?: () => boolean;
  /** Nuevo arrastre: permite reintentar el modo tras agotar los reintentos. */
  onDragStart?: () => void;
}

/** Escucha progreso de descarga y archivos soltados (solo Tauri). */
export function startMediaEvents(
  native: boolean, canDrop: () => boolean, currentChat: () => string | null = () => null,
  onRejected?: (rejected: AttachmentRejected[], selected: number) => void,
  resolveTarget?: (jid: string | null) => MediaDropTarget | null,
  drag?: MediaDragHandlers,
): () => void {
  if (!native) return () => {};
  let disposed = false;
  let lastDropTarget: string | null | undefined;
  let dragSession = false;
  const listeners: UnlistenFn[] = [];
  const sendDropTarget = (jid: string | null, force = false): void => {
    if (!force && (lastDropTarget === jid || (jid === null && lastDropTarget === undefined))) return;
    lastDropTarget = jid;
    void waSetDropTarget(jid).catch(() => {
      // Si falla no se da por enviado: el siguiente aviso lo reintenta.
      if (lastDropTarget === jid) lastDropTarget = undefined;
    });
  };
  const endDrag = (): void => {
    dragSession = false;
    mediaUi.dragging = false;
    mediaUi.dragChatJid = undefined;
    sendDropTarget(null);
  };
  const blockDrag = (): void => {
    mediaUi.dragging = false;
    mediaUi.dragChatJid = undefined;
    lastDropTarget = undefined;
  };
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
    listen<DragStateEvent | boolean>('wa://drag-state', ({ payload }) => {
      const legacy = typeof payload === 'boolean';
      const active = legacy ? payload : payload?.active === true;
      if (!active) { endDrag(); return; }
      if (!dragSession) {
        dragSession = true;
        drag?.onDragStart?.();
      }
      if (drag?.blocked?.()) { blockDrag(); return; }
      if (legacy || !drag) {
        mediaUi.dragging = canDrop();
        mediaUi.dragChatJid = undefined;
        sendDropTarget(mediaUi.dragging ? currentChat() : null, true);
        return;
      }
      mediaUi.dragging = true;
      if (drag.singlePanel()) {
        // Con un solo panel nada cambia: la capa aparece en su conversación al arrastrar.
        const allowed = canDrop();
        mediaUi.dragging = allowed;
        mediaUi.dragChatJid = undefined;
        sendDropTarget(allowed ? currentChat() : null, true);
        return;
      }
      const x = typeof payload.x === 'number' ? payload.x : Number.NaN;
      const y = typeof payload.y === 'number' ? payload.y : Number.NaN;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        mediaUi.dragChatJid = null;
        sendDropTarget(null);
        return;
      }
      const hit = drag.panelAt(x, y);
      if (!hit || !hit.canDrop) {
        // Fuera de los paneles o en uno que no acepta archivos: no cambia el activo.
        mediaUi.dragChatJid = null;
        sendDropTarget(null);
        return;
      }
      drag.activate(hit.side);
      sendDropTarget(hit.chatJid, true);
      const pendingOther = mediaUi.dropped.length > 0 && mediaUi.droppedChatJid !== hit.chatJid;
      mediaUi.dragChatJid = pendingOther ? null : hit.chatJid;
    }),
    listen<DropRejectedEvent>('wa://drop-rejected', ({ payload }) => {
      endDrag();
      const reason = payload?.reason;
      if (reason !== 'other_chat' && reason !== 'not_ready' && reason !== 'read_only') return;
      drag?.onDropRejected(reason, typeof payload.chatJid === 'string' ? payload.chatJid : null);
    }),
    listen<{
      files?: Attachment[]; chatJid?: string; rejected?: AttachmentRejected[]; selected?: number;
    }>('wa://files-dropped', ({ payload }) => {
      dragSession = false;
      mediaUi.dragging = false;
      mediaUi.dragChatJid = undefined;
      lastDropTarget = undefined;
      if (drag?.blocked?.()) {
        // No se acepta nada mientras Rust no confirme el modo de dos paneles.
        const batchId = payload?.files?.[0]?.batchId;
        if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
        return;
      }
      const targetJid = typeof payload?.chatJid === 'string' && payload.chatJid
        ? payload.chatJid : currentChat();
      const target = resolveTarget ? resolveTarget(targetJid) : null;
      // El lote pertenece al chat donde se soltó: en otro no puede aparecer.
      const accepted = resolveTarget
        ? Boolean(target?.canDrop())
        : (!payload?.chatJid || payload.chatJid === currentChat()) && canDrop();
      if (!accepted) {
        const batchId = payload?.files?.[0]?.batchId;
        if (batchId) void waClearDropped(undefined, batchId).catch(() => {});
        return;
      }
      // Llega el lote completo; la bandeja no caduca mientras está a la vista.
      setDroppedFor(targetJid, withoutSending(Array.isArray(payload?.files) ? payload.files : []));
      const rejected = Array.isArray(payload?.rejected) ? payload.rejected : [];
      if (rejected.length > 0) {
        const selected = typeof payload?.selected === 'number' ? payload.selected : rejected.length;
        if (resolveTarget) target?.onRejected?.(rejected, selected);
        else onRejected?.(rejected, selected);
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
