export type MenuInput = 'keyboard' | 'pointer';

let lastInput: MenuInput = 'keyboard';
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { lastInput = 'keyboard'; }, true);
  window.addEventListener('pointerdown', () => { lastInput = 'pointer'; }, true);
}

/** Clases de una entrada: un único resaltado (el foco) y aro solo con teclado. */
export const MENU_ITEM_STATE = 'focus:bg-surface-container-high focus:outline-none '
  + 'in-data-[input=keyboard]:focus:outline-2 in-data-[input=keyboard]:focus:outline-primary';

/**
 * Icono de una opción de menú: siempre en la rejilla de 18 px y en color neutro;
 * el foco (que sigue al puntero) lo acentúa. El botón padre lleva `group`.
 */
export const MENU_ITEM_ICON = 'h-[18px] w-[18px] shrink-0 text-on-surface-variant '
  + 'transition-colors duration-state-change group-focus:text-primary';

/** Icono de una acción destructiva (Eliminar): rojo en todos los estados, AA. */
export const MENU_ITEM_ICON_DANGER = 'h-[18px] w-[18px] shrink-0 text-error';

/**
 * Hace que el puntero y el teclado compartan el mismo elemento activo: al mover
 * el puntero el foco le sigue. `data-input` indica si debe dibujarse el aro.
 */
export function menuPointerFocus(node: HTMLElement) {
  node.dataset.input = lastInput;
  const onMove = (event: PointerEvent): void => {
    node.dataset.input = 'pointer';
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    const next = target && !target.disabled ? target : node;
    if (document.activeElement !== next) next.focus({ preventScroll: true });
  };
  const onKey = (): void => { node.dataset.input = 'keyboard'; };
  node.addEventListener('pointermove', onMove);
  node.addEventListener('keydown', onKey, true);
  return {
    destroy() {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('keydown', onKey, true);
    },
  };
}

/** Navegación por teclado de menús verticales: flechas con vuelta y Inicio/Fin. */
export function nextMenuIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}

/** Siguiente elemento enfocable al tabular dentro de un diálogo modal (ciclo). */
export function cycleFocusIndex(
  current: number,
  count: number,
  backwards = false,
): number | null {
  if (count <= 0) return null;
  if (current < 0) return backwards ? count - 1 : 0;
  if (backwards) return current <= 0 ? count - 1 : current - 1;
  return current >= count - 1 ? 0 : current + 1;
}
