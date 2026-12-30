import { untrack } from 'svelte';
import {
  clampPan,
  identityZoom,
  interpolateZoom,
  isZoomed,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  toggleZoom,
  zoomAt,
  zoomBy,
  zoomPercent,
  ZOOM_TRANSITION_MS,
  type ZoomFrame,
  type ZoomPoint,
  type ZoomState,
} from './viewer-zoom';

const EMPTY_FRAME: ZoomFrame = { fit: { width: 0, height: 0 }, max: { width: 0, height: 0 } };

function sameZoom(a: ZoomState, b: ZoomState): boolean {
  return a.scale === b.scale && a.x === b.x && a.y === b.y;
}

export interface ViewerZoomOptions {
  /** Permite apagar las transiciones (prefers-reduced-motion en la vista). */
  reducedMotion?: () => boolean;
}

/**
 * Estado reactivo del zoom del visor (Svelte 5). Los cálculos viven en
 * `viewer-zoom.ts`; aquí se guardan el estado, la geometría y la animación
 * corta de botones/teclado/doble clic, que se puede interrumpir en cualquier
 * fotograma porque siempre parte del estado visible actual.
 */
export function createViewerZoom(options: ViewerZoomOptions = {}) {
  let current = $state<ZoomState>(identityZoom());
  let dragging = $state(false);
  let frame: ZoomFrame = EMPTY_FRAME;
  let animationFrame: number | null = null;

  const hasFrame = (): boolean =>
    frame.fit.width > 0 && frame.fit.height > 0 && frame.max.width > 0 && frame.max.height > 0;

  const prefersReduced = (): boolean => {
    if (options.reducedMotion) return options.reducedMotion();
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  const canAnimate = (): boolean =>
    !prefersReduced()
    && typeof requestAnimationFrame === 'function'
    && typeof performance !== 'undefined'
    && typeof performance.now === 'function';

  function cancelAnimation(): void {
    if (animationFrame === null) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }

  /** Anima desde el estado visible actual hasta `target`; si se interrumpe, sigue desde ahí. */
  function animateTo(target: ZoomState): void {
    cancelAnimation();
    if (!hasFrame()) return;
    const to = clampPan(target, frame);
    if (sameZoom(current, to)) return;
    if (!canAnimate()) {
      current = to;
      return;
    }
    const from: ZoomState = { ...current };
    const start = performance.now();
    const step = (now?: number): void => {
      const elapsed = (typeof now === 'number' ? now : performance.now()) - start;
      const t = Math.min(1, Math.max(0, elapsed / ZOOM_TRANSITION_MS));
      if (t >= 1) {
        animationFrame = null;
        current = to;
        return;
      }
      const eased = 1 - (1 - t) ** 3;
      current = clampPan(interpolateZoom(from, to, eased), frame);
      animationFrame = requestAnimationFrame(step);
    };
    animationFrame = requestAnimationFrame(step);
  }

  return {
    get state(): ZoomState {
      return { scale: current.scale, x: current.x, y: current.y };
    },
    get scale(): number {
      return current.scale;
    },
    get x(): number {
      return current.x;
    },
    get y(): number {
      return current.y;
    },
    get percent(): number {
      return zoomPercent(current);
    },
    get zoomed(): boolean {
      return isZoomed(current);
    },
    get dragging(): boolean {
      return dragging;
    },
    get canZoomIn(): boolean {
      return current.scale < MAX_ZOOM - 0.001;
    },
    get canZoomOut(): boolean {
      return current.scale > MIN_ZOOM + 0.001;
    },
    get transform(): string {
      return `translate(${current.x}px, ${current.y}px) scale(${current.scale})`;
    },
    cancelAnimation,
    /**
     * Fija la foto ajustada y el escenario disponible. Si la ventana cambia con
     * zoom activo, vuelve a limitar el desplazamiento a los topes nuevos.
     */
    setFrame(next: ZoomFrame): void {
      cancelAnimation();
      frame = {
        fit: { width: next.fit.width, height: next.fit.height },
        max: { width: next.max.width, height: next.max.height },
      };
      if (!hasFrame()) return;
      // Leer el estado anterior sin suscribir al $effect que llama a setFrame:
      // así el efecto solo depende de la geometría y no se relanza a sí mismo.
      const previous = untrack(() => current);
      const clamped = clampPan(previous, frame);
      if (sameZoom(previous, clamped)) return;
      current = clamped;
    },
    /** Vuelve a 1x; con `animate` usa la transición corta (botón o tecla 0). */
    reset(animate = false): void {
      dragging = false;
      if (animate) {
        cancelAnimation();
        const target = identityZoom();
        if (!hasFrame()) {
          current = target;
          return;
        }
        if (!canAnimate()) {
          current = target;
          return;
        }
        animateTo(target);
        return;
      }
      cancelAnimation();
      current = identityZoom();
    },
    zoomBy(factor: number, point: ZoomPoint | null, animate = false): void {
      if (!hasFrame()) return;
      cancelAnimation();
      const target = zoomBy(current, factor, point, frame);
      if (animate) animateTo(target);
      else current = target;
    },
    zoomTo(scale: number, point: ZoomPoint | null, animate = false): void {
      if (!hasFrame()) return;
      cancelAnimation();
      const target = zoomAt(current, scale, point, frame);
      if (animate) animateTo(target);
      else current = target;
    },
    zoomFrom(base: ZoomState, scale: number, point: ZoomPoint | null): void {
      if (!hasFrame()) return;
      cancelAnimation();
      current = zoomAt(base, scale, point, frame);
    },
    toggle(point: ZoomPoint | null): void {
      if (!hasFrame()) return;
      cancelAnimation();
      animateTo(toggleZoom(current, point, frame));
    },
    panBy(dx: number, dy: number): void {
      if (!hasFrame()) return;
      cancelAnimation();
      current = panBy(current, dx, dy, frame);
    },
    panFrom(start: ZoomState, dx: number, dy: number): void {
      if (!hasFrame()) return;
      cancelAnimation();
      current = panBy(start, dx, dy, frame);
    },
    setDragging(value: boolean): void {
      dragging = value;
    },
  };
}

export type ViewerZoom = ReturnType<typeof createViewerZoom>;
