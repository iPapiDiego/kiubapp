/** Ancho mínimo de cada panel y hueco del divisor. */
export const SPLIT_MIN_PANEL = 360;
export const SPLIT_DIVIDER = 12;
const KEY_STEP = 0.05;

export type SplitSide = 'left' | 'right';

export interface SplitLayoutInput {
  width: number;
  ratio: number;
  active: SplitSide;
}

export interface SplitLayout {
  split: boolean;
  left: number;
  right: number;
}

/** Límites de proporción que respetan el ancho mínimo de ambos paneles. */
export function splitRatioBounds(width: number): { min: number; max: number } {
  const available = Math.max(0, Number(width) - SPLIT_DIVIDER);
  if (available < SPLIT_MIN_PANEL * 2) return { min: 0.5, max: 0.5 };
  const min = SPLIT_MIN_PANEL / available;
  return { min, max: 1 - min };
}

/** Ancho visible de cada panel: dos lados o solo el activo a todo el ancho. */
export function splitLayout({ width, ratio, active }: SplitLayoutInput): SplitLayout {
  const total = Math.max(0, Number.isFinite(width) ? width : 0);
  const available = Math.max(0, total - SPLIT_DIVIDER);
  if (available < SPLIT_MIN_PANEL * 2) {
    return {
      split: false,
      left: active === 'left' ? total : 0,
      right: active === 'right' ? total : 0,
    };
  }
  const { min, max } = splitRatioBounds(total);
  const wanted = Number.isFinite(ratio) ? ratio : 0.5;
  const clamped = Math.min(max, Math.max(min, wanted));
  const left = Math.min(available - SPLIT_MIN_PANEL, Math.max(SPLIT_MIN_PANEL, Math.round(available * clamped)));
  return { split: true, left, right: available - left };
}

/** Flechas, Inicio y Fin mueven el divisor sin cruzar el mínimo de 360 px. */
export function dividerKey(key: string, { width, ratio }: { width: number; ratio: number }): number {
  const { min, max } = splitRatioBounds(width);
  const current = Math.min(max, Math.max(min, Number.isFinite(ratio) ? ratio : 0.5));
  if (key === 'ArrowLeft') return Math.max(min, current - KEY_STEP);
  if (key === 'ArrowRight') return Math.min(max, current + KEY_STEP);
  if (key === 'Home') return min;
  if (key === 'End') return max;
  return Number.isFinite(ratio) ? ratio : 0.5;
}
