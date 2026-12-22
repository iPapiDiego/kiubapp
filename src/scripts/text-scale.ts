/** Tamaño del texto de la app: preferencia local validada y aplicada antes de pintar. */
export type TextScale = 'small' | 'normal' | 'large' | 'xlarge';

export interface TextScaleOption {
  id: TextScale;
  label: string;
  /** Factor que multiplica los tamaños de mensajes, chats y cuadro de texto. */
  scale: number;
  /** Altura de fila de la lista de chats, coherente con la lista virtual. */
  rowHeight: number;
}

export const TEXT_SCALE_STORAGE_KEY = 'text-scale';
export const TEXT_SCALE_CHANGE_EVENT = 'wa-text-scale-change';
export const DEFAULT_TEXT_SCALE: TextScale = 'normal';

export const TEXT_SCALE_OPTIONS: readonly TextScaleOption[] = [
  { id: 'small', label: 'Pequeño', scale: 0.875, rowHeight: 60 },
  { id: 'normal', label: 'Normal', scale: 1, rowHeight: 64 },
  { id: 'large', label: 'Grande', scale: 1.125, rowHeight: 72 },
  { id: 'xlarge', label: 'Muy grande', scale: 1.25, rowHeight: 80 },
];

/** Devuelve un tamaño válido o «normal» si el valor falta o no pertenece al contrato. */
export function parseTextScale(value: string | null | undefined): TextScale {
  return TEXT_SCALE_OPTIONS.some((option) => option.id === value)
    ? (value as TextScale)
    : DEFAULT_TEXT_SCALE;
}

export function textScaleFactor(scale: TextScale): number {
  return TEXT_SCALE_OPTIONS.find((option) => option.id === scale)?.scale ?? 1;
}

/** Altura en píxeles de una fila de chats para el tamaño indicado. */
export function chatRowHeight(scale: TextScale): number {
  return TEXT_SCALE_OPTIONS.find((option) => option.id === scale)?.rowHeight ?? 64;
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(TEXT_SCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readTextScale(): TextScale {
  return parseTextScale(readRaw());
}

export function writeTextScale(scale: TextScale): void {
  try {
    localStorage.setItem(TEXT_SCALE_STORAGE_KEY, parseTextScale(scale));
  } catch {
    /* El ajuste sigue activo en memoria. */
  }
}

/** Tamaño activo en `<html>` (lo fija theme-init.js antes del primer pintado). */
export function currentTextScale(): TextScale {
  const stored = typeof document !== 'undefined'
    ? document.documentElement?.dataset?.textScale
    : undefined;
  return stored ? parseTextScale(stored) : readTextScale();
}

/** Aplica el atributo que usan los estilos y avisa a las listas virtuales. */
export function applyTextScale(scale: TextScale): void {
  const next = parseTextScale(scale);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.textScale = next;
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(TEXT_SCALE_CHANGE_EVENT, { detail: next }));
  }
}

export function subscribeTextScale(listener: (scale: TextScale) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (event: Event): void => {
    listener(parseTextScale((event as CustomEvent).detail));
  };
  window.addEventListener(TEXT_SCALE_CHANGE_EVENT, handler);
  return () => window.removeEventListener(TEXT_SCALE_CHANGE_EVENT, handler);
}

function syncButtons(scale: TextScale): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll<HTMLButtonElement>('[data-text-scale-option]').forEach((button) => {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.textScaleOption === scale),
    );
  });
}

/** Conecta los botones de Ajustes y restaura la preferencia guardada (valida y corrige). */
export function setupTextScalePreference(): void {
  const raw = readRaw();
  const initial = parseTextScale(raw);
  if (raw !== null && raw !== initial) writeTextScale(initial);
  applyTextScale(initial);
  syncButtons(initial);
  if (typeof document === 'undefined') return;
  document.querySelectorAll<HTMLButtonElement>('[data-text-scale-option]').forEach((button) => {
    button.addEventListener('click', () => {
      const next = parseTextScale(button.dataset.textScaleOption ?? null);
      writeTextScale(next);
      applyTextScale(next);
      syncButtons(next);
    });
  });
}
