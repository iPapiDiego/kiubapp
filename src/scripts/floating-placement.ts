/** Utilidades puras de colocación para capas flotantes (barras, menús y selectores). */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  left: number;
  top: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Coloca una capa de tamaño medido junto a un punto (clic derecho) sin salirse. */
export function placeAtPoint(
  anchor: { x: number; y: number },
  size: Size,
  bounds: Box,
  margin = 8,
): Point {
  return {
    left: clamp(anchor.x, bounds.left + margin, bounds.right - margin - size.width),
    top: clamp(anchor.y, bounds.top + margin, bounds.bottom - margin - size.height),
  };
}

/** Indica si una capa de tamaño `size` cabe entera dentro de `bounds` con el margen dado. */
export function fitsInsideBounds(size: Size, bounds: Box, margin = 8): boolean {
  return size.width <= bounds.right - bounds.left - margin * 2
    && size.height <= bounds.bottom - bounds.top - margin * 2;
}

/** Usa los límites preferidos si la capa cabe entera; si no, los de respaldo. */
export function resolveLayerBounds(
  size: Size,
  preferred: Box,
  fallback: Box,
  margin = 8,
): Box {
  return fitsInsideBounds(size, preferred, margin) ? preferred : fallback;
}

export interface NearAnchorOptions {
  align?: 'start' | 'end';
  gap?: number;
  margin?: number;
}

/** Coloca debajo del ancla si cabe y, si no, encima; siempre dentro de `bounds`. */
export function placeNearAnchor(
  anchor: Box,
  size: Size,
  bounds: Box,
  options: NearAnchorOptions = {},
): Point {
  const { align = 'start', gap = 8, margin = 8 } = options;
  const minLeft = bounds.left + margin;
  const minTop = bounds.top + margin;
  const maxLeft = bounds.right - margin - size.width;
  const maxTop = bounds.bottom - margin - size.height;
  const rawLeft = align === 'end' ? anchor.right - size.width : anchor.left;
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - size.height;
  const fitsBelow = below <= maxTop;
  const fitsAbove = above >= minTop;
  const top = fitsBelow ? below : fitsAbove ? above : clamp(below, minTop, maxTop);
  return {
    left: clamp(rawLeft, minLeft, maxLeft),
    top: clamp(top, minTop, maxTop),
  };
}

export interface FloatingBarOptions {
  bubble: Box;
  bounds: Box;
  size: Size;
  /** Lado preferido: a la derecha de la burbuja entrante o a la izquierda de la propia. */
  side: 'left' | 'right';
  gap?: number;
  margin?: number;
}

export interface FloatingBarPlacement extends Point {
  placement: 'side' | 'above' | 'below' | 'overlay';
}

/**
 * Coloca la cápsula de acciones pegada a la burbuja dentro de los límites visibles
 * del panel. Si el lateral no cabe, prueba encima, debajo y por último superpuesta.
 */
export function placeFloatingBar(options: FloatingBarOptions): FloatingBarPlacement {
  const { bubble, bounds, size, side } = options;
  const gap = options.gap ?? 8;
  const margin = options.margin ?? 8;
  const minLeft = bounds.left + margin;
  const minTop = bounds.top + margin;
  const maxLeft = bounds.right - margin - size.width;
  const maxTop = bounds.bottom - margin - size.height;
  const preferredLeft = side === 'right'
    ? bubble.right + gap
    : bubble.left - gap - size.width;
  if (preferredLeft >= minLeft && preferredLeft <= maxLeft) {
    return {
      left: preferredLeft,
      top: clamp(bubble.top, minTop, maxTop),
      placement: 'side',
    };
  }
  const left = clamp(
    side === 'right' ? bubble.right - size.width : bubble.left,
    minLeft,
    maxLeft,
  );
  const above = bubble.top - gap - size.height;
  if (above >= minTop) return { left, top: above, placement: 'above' };
  const below = bubble.bottom + gap;
  if (below <= maxTop) return { left, top: below, placement: 'below' };
  return { left, top: clamp(bubble.top, minTop, maxTop), placement: 'overlay' };
}
