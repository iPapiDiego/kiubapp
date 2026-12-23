import type { IconName } from '../lib/icons';
import { clamp, type Box, type Point, type Size } from './floating-placement';

/** Entrada de un menú contextual; con `children` abre un submenú. */
export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  disabled?: boolean;
  danger?: boolean;
  children?: ContextMenuItem[];
  onselect?: () => void;
}

/** Coloca el submenú a la derecha de su entrada y, si no cabe, a la izquierda. */
export function placeSubmenu(parent: Box, size: Size, bounds: Box, gap = 4, margin = 8): Point {
  const right = parent.right + gap;
  const fits = right + size.width <= bounds.right - margin;
  const left = fits ? right : parent.left - gap - size.width;
  return {
    left: clamp(left, bounds.left + margin, bounds.right - margin - size.width),
    top: clamp(parent.top - gap, bounds.top + margin, bounds.bottom - margin - size.height),
  };
}

const NON_TEXT_INPUTS = ['button', 'checkbox', 'color', 'file', 'radio', 'range', 'reset', 'submit'];

/** Campo de texto donde se conserva el menú nativo (cortar, copiar, pegar). */
export function isTextField(element: {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
} | null): boolean {
  if (!element) return false;
  if (element.isContentEditable === true) return true;
  if (element.tagName === 'TEXTAREA') return true;
  return element.tagName === 'INPUT' && !NON_TEXT_INPUTS.includes(element.type ?? 'text');
}

/** Indica si el punto cae sobre alguno de los rectángulos de la selección. */
export function pointInRects(x: number, y: number, rects: ArrayLike<Box>): boolean {
  return Array.from(rects).some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}

/** Texto ya seleccionado dentro de un mensaje bajo el puntero. */
function onSelectedMessageText(event: MouseEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest('[role="log"]')) return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.toString().trim()) return false;
  return pointInRects(event.clientX, event.clientY, selection.getRangeAt(0).getClientRects());
}

/**
 * Anula el menú del navegador salvo en campos de texto y texto seleccionado.
 * La selección se mira al pulsar el botón: WebKit selecciona la palabra bajo el
 * puntero antes de emitir `contextmenu`, y eso no cuenta como selección previa.
 */
export function installNativeMenuGuard(): () => void {
  let selected: boolean | null = null;
  const onPointerDown = (event: PointerEvent): void => {
    const secondary = event.button === 2 || (event.button === 0 && event.ctrlKey);
    selected = secondary ? onSelectedMessageText(event) : null;
  };
  const onContextMenu = (event: MouseEvent): void => {
    const keepSelection = selected ?? onSelectedMessageText(event);
    selected = null;
    if (isTextField(event.target as HTMLInputElement | null) || keepSelection) {
      // Los menús propios no deben anular el nativo en estos casos.
      event.stopPropagation();
      return;
    }
    event.preventDefault();
  };
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('contextmenu', onContextMenu, true);
  return () => {
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('contextmenu', onContextMenu, true);
  };
}
