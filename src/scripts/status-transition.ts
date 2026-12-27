/** Transición corta de la foto al visor de estados: solo `transform` y `opacity`. */

export interface StatusOriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StatusEnterKeyframe {
  transform: string;
  opacity: number;
  [property: string]: string | number | null | undefined;
}

export const STATUS_ENTER_MS = 240;
const STATUS_ENTER_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** Rectángulo visible de la foto de origen; null si no existe o no tiene tamaño. */
export function captureStatusOrigin(source: Element | null | undefined): StatusOriginRect | null {
  if (!source || typeof source.getBoundingClientRect !== 'function') return null;
  const rect = source.getBoundingClientRect();
  if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top)) return null;
  if (rect.width <= 0 || rect.height <= 0) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/**
 * Fotogramas para que el visor nazca sobre la foto y ocupe su sitio. La escala y el
 * desplazamiento se calculan con el origen de transformación por defecto (centro).
 */
export function statusEnterKeyframes(
  origin: StatusOriginRect,
  target: StatusOriginRect,
): [StatusEnterKeyframe, StatusEnterKeyframe] | null {
  if (target.width <= 0 || target.height <= 0) return null;
  const scaleX = origin.width / target.width;
  const scaleY = origin.height / target.height;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY)) return null;
  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;
  const originCenterX = origin.left + origin.width / 2;
  const originCenterY = origin.top + origin.height / 2;
  const dx = Math.round((originCenterX - targetCenterX) * 100) / 100;
  const dy = Math.round((originCenterY - targetCenterY) * 100) / 100;
  const sx = Math.round(scaleX * 10000) / 10000;
  const sy = Math.round(scaleY * 10000) / 10000;
  return [
    { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.25 },
    { transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 },
  ];
}

export function statusEnterOptions(reduced: boolean): KeyframeAnimationOptions | null {
  if (reduced) return null;
  return { duration: STATUS_ENTER_MS, easing: STATUS_ENTER_EASING };
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function'
    && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Anima el visor desde la foto; con «reducir movimiento» o sin foto no hace nada. */
export function playStatusEnter(
  node: HTMLElement,
  origin: StatusOriginRect | null | undefined,
  reduced: boolean = prefersReducedMotion(),
): Animation | null {
  if (!origin || typeof node.animate !== 'function') return null;
  const options = statusEnterOptions(reduced);
  if (!options) return null;
  const box = node.getBoundingClientRect();
  const frames = statusEnterKeyframes(origin, {
    left: box.left, top: box.top, width: box.width, height: box.height,
  });
  if (!frames) return null;
  return node.animate(frames as Keyframe[], options);
}
