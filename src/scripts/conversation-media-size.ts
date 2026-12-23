import type { Message } from '../types/wa';
import { onAccountChange } from './account-reset';
import {
  mediaBox,
  type MediaBox,
  type MediaBoxInput,
  type MediaBoxKind,
} from './conversation-media-box';

export interface MediaMeasure {
  width: number;
  height: number;
}

/** Entradas máximas de la caché de medidas naturales por mensaje. */
export const MEDIA_MEASURE_LIMIT = 500;
export const MEDIA_MEASURE_MAX_SIDE = 20000;

type MeasureMessage = Pick<Message, 'id' | 'chat_jid'> & { media?: MediaBoxInput | null };

const measures = new Map<string, MediaMeasure>();
const listeners = new Set<() => void>();

/** Clave en memoria; nunca se registra ni se expone fuera de la app. */
export function mediaMeasureKey(message: Pick<Message, 'id' | 'chat_jid'>): string {
  return `${message.chat_jid}:${message.id}`;
}

export function validMediaDimensions(width: unknown, height: unknown): boolean {
  const w = Number(width);
  const h = Number(height);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
    && w <= MEDIA_MEASURE_MAX_SIDE && h <= MEDIA_MEASURE_MAX_SIDE;
}

function storedInMessage(media: MediaBoxInput | null | undefined): boolean {
  return Boolean(media && validMediaDimensions(media.width, media.height));
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/**
 * Guarda en memoria las medidas naturales de una miniatura o imagen cargada
 * (solo si el mensaje no traía width/height). La caché es acotada por mensaje
 * con desalojo LRU y avisa a las vistas para recalcular cajas y alturas.
 */
export function rememberMediaMeasure(
  message: MeasureMessage,
  width: number,
  height: number,
): boolean {
  if (storedInMessage(message.media)) return false;
  return rememberMeasure(mediaMeasureKey(message), width, height);
}

function rememberMeasure(key: string, width: number, height: number): boolean {
  if (!key || !validMediaDimensions(width, height)) return false;
  const entry: MediaMeasure = { width: Math.round(width), height: Math.round(height) };
  if (!validMediaDimensions(entry.width, entry.height)) return false;
  const previous = measures.get(key);
  if (previous && previous.width === entry.width && previous.height === entry.height) {
    return false;
  }
  measures.delete(key);
  measures.set(key, entry);
  while (measures.size > MEDIA_MEASURE_LIMIT) {
    const oldest = measures.keys().next().value;
    if (oldest === undefined) break;
    measures.delete(oldest);
  }
  notify();
  return true;
}

export function mediaMeasureFor(message: Pick<Message, 'id' | 'chat_jid'>): MediaMeasure | null {
  return measures.get(mediaMeasureKey(message)) ?? null;
}

export function mediaMeasureCacheSize(): number {
  return measures.size;
}

/** Medidas efectivas: primero las del mensaje y si faltan, las naturales cacheadas. */
export function effectiveMediaSize(
  message: MeasureMessage,
): MediaBoxInput | null | undefined {
  if (storedInMessage(message.media)) return message.media;
  return mediaMeasureFor(message as Pick<Message, 'id' | 'chat_jid'>) ?? message.media;
}

/** Caja de la foto/vídeo usando las medidas del mensaje o las naturales ya cargadas. */
export function mediaBoxForMessage(
  message: MeasureMessage & Pick<Message, 'id' | 'chat_jid'>,
  kind: MediaBoxKind,
): MediaBox {
  return mediaBox(effectiveMediaSize(message), kind);
}

/** Vacía la caché de medidas; se llama al bloquear y al cambiar de cuenta. */
export function clearMediaMeasures(): void {
  if (measures.size === 0) return;
  measures.clear();
  notify();
}

export function subscribeMediaMeasures(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('shell-lock-changed', (event) => {
    const detail = (event as CustomEvent<{ locked?: boolean }>).detail;
    if (detail?.locked !== false) clearMediaMeasures();
  });
  onAccountChange((change) => {
    if (change.type === 'reset') clearMediaMeasures();
  });
}
