/** Tamaño de la foto en el visor: ni menor que su burbuja ni mayor que 80vw × 70vh. */
export interface ViewerFit {
  width: number;
  height: number;
}

export const VIEWER_MAX_WIDTH_RATIO = 0.8;
export const VIEWER_MAX_HEIGHT_RATIO = 0.7;

/**
 * Escala una imagen conservando su proporción: las grandes caben en 80vw×70vh
 * sin ampliarse por encima de su tamaño natural; las pequeñas crecen al menos
 * hasta cubrir `minWidth`×`minHeight` (la caja de la burbuja) si la ventana lo permite.
 */
export function viewerImageSize(
  naturalWidth: number,
  naturalHeight: number,
  minWidth: number,
  minHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): ViewerFit | null {
  if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight)
    || naturalWidth <= 0 || naturalHeight <= 0) {
    return null;
  }
  const maxWidth = Math.max(1, viewportWidth * VIEWER_MAX_WIDTH_RATIO);
  const maxHeight = Math.max(1, viewportHeight * VIEWER_MAX_HEIGHT_RATIO);
  let scale = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
  const floorWidth = Number.isFinite(minWidth) ? Math.max(0, minWidth) : 0;
  const floorHeight = Number.isFinite(minHeight) ? Math.max(0, minHeight) : 0;
  if (naturalWidth * scale < floorWidth || naturalHeight * scale < floorHeight) {
    scale = Math.max(
      scale,
      floorWidth > 0 ? floorWidth / naturalWidth : 0,
      floorHeight > 0 ? floorHeight / naturalHeight : 0,
    );
  }
  scale = Math.min(scale, maxWidth / naturalWidth, maxHeight / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}
