/**
 * Preparación local de fotos para la exportación a PDF.
 *
 * La vista previa de 800 px, si existe, se usa tal cual. El original ya
 * descargado se reduce en un canvas a JPEG de 1.200 px de lado como máximo;
 * si el origen asset no permite leer el canvas, se conserva la URL original
 * (el CSS la limita a 95 mm) y se informa en el informe de la tarea.
 */
import type { ExportCachedPhoto } from '../types/export';

export const EXPORT_REDUCED_MAX_SIDE = 1200;
export const EXPORT_JPEG_QUALITY = 0.82;

export type LocalPhotoResult =
  | { status: 'ok'; url: string }
  | { status: 'load-failed' }
  | { status: 'reduce-failed'; url: string };

/** Escala manteniendo proporción para que el lado mayor no pase de `maxSide`. */
export function fitImageSize(
  width: number,
  height: number,
  maxSide: number = EXPORT_REDUCED_MAX_SIDE,
): { width: number; height: number } {
  const safe = (value: number): number =>
    Number.isFinite(value) && value > 0 ? Math.round(value) : 1;
  const w = safe(width);
  const h = safe(height);
  const limit = Number.isFinite(maxSide) && maxSide >= 1 ? Math.floor(maxSide) : EXPORT_REDUCED_MAX_SIDE;
  const longest = Math.max(w, h);
  if (longest <= limit) return { width: w, height: h };
  const scale = limit / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

function loadImageElement(url: string, cors = false): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    if (cors) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Comprueba que la URL de la caché se puede cargar; si no, se usa la miniatura. */
export async function verifyLocalImage(url: string): Promise<boolean> {
  if (typeof Image === 'undefined') return true;
  return (await loadImageElement(url)) !== null;
}

/** Reduce un original local a JPEG de lado máximo 1.200 px mediante canvas. */
export async function reduceLocalImage(
  url: string,
  maxSide: number = EXPORT_REDUCED_MAX_SIDE,
): Promise<LocalPhotoResult> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return { status: 'reduce-failed', url };
  }
  // El protocolo asset de Tauri responde con Access-Control-Allow-Origin del
  // origen de la ventana; si el intento CORS falla se prueba normal.
  const image = (await loadImageElement(url, true)) ?? (await loadImageElement(url));
  if (!image) return { status: 'load-failed' };
  try {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const size = fitImageSize(width, height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) return { status: 'reduce-failed', url };
    context.drawImage(image, 0, 0, size.width, size.height);
    const data = canvas.toDataURL('image/jpeg', EXPORT_JPEG_QUALITY);
    if (!data.startsWith('data:image/jpeg')) return { status: 'reduce-failed', url };
    return { status: 'ok', url: data };
  } catch {
    // Canvas bloqueado por origen (asset://) o error al codificar.
    return { status: 'reduce-failed', url };
  }
}

/** Prepara la foto local: la vista previa se valida; el original se reduce. */
export async function prepareLocalPhoto(local: ExportCachedPhoto): Promise<LocalPhotoResult> {
  if (local.kind === 'preview') {
    return (await verifyLocalImage(local.url))
      ? { status: 'ok', url: local.url }
      : { status: 'load-failed' };
  }
  return reduceLocalImage(local.url);
}
