/**
 * «Más opciones» de la lista vive en `body`: así su hueco no recorta el propio
 * menú. Se alinea bajo su botón y se cierra al cambiar de sección o bloquear.
 */
import { placeNearAnchor } from './floating-placement';
import { placeMenuHole, removeMenuHole } from './menu-holes';

interface Options {
  anchor: HTMLElement | null;
  onclose: () => void;
}

export function listMenu(node: HTMLElement, options: Options): { destroy: () => void } {
  const place = (): void => {
    const rect = options.anchor?.getBoundingClientRect();
    if (!rect) return;
    const size = { width: node.offsetWidth, height: node.offsetHeight };
    const bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const pos = placeNearAnchor(rect, size, bounds, { align: 'end', gap: 4 });
    node.style.left = `${pos.left}px`;
    node.style.top = `${pos.top}px`;
    placeMenuHole(node);
  };
  const close = (): void => options.onclose();
  document.body.appendChild(node);
  place();
  window.addEventListener('resize', place);
  window.addEventListener('shell-navigate', close);
  window.addEventListener('shell-lock-changed', close);
  return {
    destroy() {
      window.removeEventListener('resize', place);
      window.removeEventListener('shell-navigate', close);
      window.removeEventListener('shell-lock-changed', close);
      removeMenuHole(node);
      node.remove();
    },
  };
}
