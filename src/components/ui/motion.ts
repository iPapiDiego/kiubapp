import { isLinux } from '../../scripts/linux-lite';

const EASE_ENTER = 'cubic-bezier(0.2, 0, 0, 1)';

export function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Acción Svelte: entrada escalonada de los primeros 8 elementos cada vez que la
 * sección (`section[id$="-view"]`) pasa a ser visible. No se dispara al filtrar,
 * al hacer scroll ni al reciclar filas virtualizadas.
 */
export function staggerOnShow(node: HTMLElement, selector: string) {
  const section = node.closest<HTMLElement>('section[id$="-view"]');
  let running: Animation[] = [];
  const stop = (): void => {
    running.forEach((animation) => animation.cancel());
    running = [];
  };
  const observer = new MutationObserver(() => {
    stop();
    if (!section || section.hidden || isLinux() || reducedMotion()) return;
    running = [...node.querySelectorAll<HTMLElement>(selector)].slice(0, 8).map((item, index) =>
      item.animate([{ opacity: 0, transform: 'translateY(10px)' }, {}], {
        duration: 220,
        delay: index * 28,
        easing: EASE_ENTER,
        fill: 'backwards',
      }),
    );
  });
  if (section) observer.observe(section, { attributes: true, attributeFilter: ['hidden'] });
  return {
    destroy(): void {
      observer.disconnect();
      stop();
    },
  };
}

/** Entrada corta de un contenido que reemplaza a otro; `direction` indica de qué lado llega. */
export function slideIn(node: HTMLElement, direction: 1 | -1): Animation | undefined {
  if (reducedMotion() || typeof node.animate !== 'function') return undefined;
  return node.animate(
    [{ opacity: 0, transform: `translateX(${direction * 16}px)` }, {}],
    { duration: 220, easing: EASE_ENTER },
  );
}
