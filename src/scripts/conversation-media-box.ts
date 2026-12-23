/** Tamaño reservado para fotos y vídeos de la conversación según su proporción. */
export interface MediaBoxInput {
  width?: number | null;
  height?: number | null;
}

export type MediaBoxKind = 'image' | 'video';

export interface MediaBox {
  width: number;
  height: number;
  /** Solo las proporciones extremas se recortan con object-cover. */
  crop: boolean;
  /** false cuando el mensaje no trae medidas y se usa la proporción de reserva. */
  known: boolean;
}

export const MEDIA_MAX_WIDTH = 330;
export const MEDIA_MAX_HEIGHT = 360;
export const MEDIA_MIN_WIDTH = 120;
export const MEDIA_MIN_HEIGHT = 96;
/** Relación máxima (ancho/alto) antes de recortar; la inversa limita el vertical. */
export const MEDIA_EXTREME_RATIO = 3.3;

export const PHOTO_FALLBACK = { width: 288, height: 216 } as const;
export const VIDEO_FALLBACK = { width: 288, height: 192 } as const;

function fallback(kind: MediaBoxKind): MediaBox {
  const base = kind === 'video' ? VIDEO_FALLBACK : PHOTO_FALLBACK;
  return { width: base.width, height: base.height, crop: false, known: false };
}

/**
 * Caja visible de una foto o vídeo: mantiene la proporción de `width`/`height`,
 * con máximo 330×360 px y un mínimo razonable. Sin medidas usa la reserva 4:3
 * (foto) o 3:2 (vídeo) para reservar el espacio antes de cargar.
 */
export function mediaBox(
  media: MediaBoxInput | null | undefined,
  kind: MediaBoxKind = 'image',
): MediaBox {
  const width = Number(media?.width);
  const height = Number(media?.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return fallback(kind);
  }
  const aspect = width / height;
  if (aspect > MEDIA_EXTREME_RATIO) {
    const boxWidth = Math.round(
      Math.min(MEDIA_MAX_WIDTH, Math.max(MEDIA_MIN_WIDTH, Math.min(width, MEDIA_MAX_WIDTH))),
    );
    return {
      width: boxWidth,
      height: Math.round(boxWidth / MEDIA_EXTREME_RATIO),
      crop: true,
      known: true,
    };
  }
  if (aspect < 1 / MEDIA_EXTREME_RATIO) {
    const boxHeight = Math.round(
      Math.min(MEDIA_MAX_HEIGHT, Math.max(MEDIA_MIN_HEIGHT, Math.min(height, MEDIA_MAX_HEIGHT))),
    );
    return {
      width: Math.round(boxHeight / MEDIA_EXTREME_RATIO),
      height: boxHeight,
      crop: true,
      known: true,
    };
  }
  let scale = Math.min(1, MEDIA_MAX_WIDTH / width, MEDIA_MAX_HEIGHT / height);
  if (width * scale < MEDIA_MIN_WIDTH || height * scale < MEDIA_MIN_HEIGHT) {
    scale = Math.max(scale, MEDIA_MIN_WIDTH / width, MEDIA_MIN_HEIGHT / height);
  }
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    crop: false,
    known: true,
  };
}

/** Altura real de la caja cuando el hueco disponible es menor que su ancho máximo. */
export function fittedMediaHeight(box: MediaBox, availableWidth: number): number {
  const width = Math.max(1, Math.min(box.width, Math.max(1, availableWidth)));
  return width * (box.height / box.width);
}

/** Estilo CSS de la caja: ancho máximo reservado y proporción para ajustarse al hueco. */
export function mediaBoxStyle(box: MediaBox): string {
  return `width: ${box.width}px; max-width: 100%; aspect-ratio: ${box.width} / ${box.height};`;
}
