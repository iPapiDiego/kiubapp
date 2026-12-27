import { untrack } from 'svelte';
import {
  clampPan,
  identityZoom,
  isZoomed,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  toggleZoom,
  zoomAt,
  zoomBy,
  zoomPercent,
  type ZoomFrame,
  type ZoomPoint,
  type ZoomState,
} from './viewer-zoom';

const EMPTY_FRAME: ZoomFrame = { fit: { width: 0, height: 0 }, max: { width: 0, height: 0 } };

function sameZoom(a: ZoomState, b: ZoomState): boolean {
  return a.scale === b.scale && a.x === b.x && a.y === b.y;
}

/**
 * Estado reactivo del zoom del visor (Svelte 5). Los cálculos viven en
 * `viewer-zoom.ts`; aquí solo se guarda el estado, la geometría vigente y las
 * acciones, recalculando los topes cuando cambia la ventana o la foto.
 */
export function createViewerZoom() {
  let current = $state<ZoomState>(identityZoom());
  let dragging = $state(false);
  let frame: ZoomFrame = EMPTY_FRAME;

  const hasFrame = (): boolean =>
    frame.fit.width > 0 && frame.fit.height > 0 && frame.max.width > 0 && frame.max.height > 0;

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
    /**
     * Fija la foto ajustada y el máximo del visor. Si la ventana cambia con
     * zoom activo, vuelve a limitar el desplazamiento a los topes nuevos.
     */
    setFrame(next: ZoomFrame): void {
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
    reset(): void {
      current = identityZoom();
      dragging = false;
    },
    zoomBy(factor: number, point: ZoomPoint | null): void {
      if (!hasFrame()) return;
      current = zoomBy(current, factor, point, frame);
    },
    zoomTo(scale: number, point: ZoomPoint | null): void {
      if (!hasFrame()) return;
      current = zoomAt(current, scale, point, frame);
    },
    zoomFrom(base: ZoomState, scale: number, point: ZoomPoint | null): void {
      if (!hasFrame()) return;
      current = zoomAt(base, scale, point, frame);
    },
    toggle(point: ZoomPoint | null): void {
      if (!hasFrame()) return;
      current = toggleZoom(current, point, frame);
    },
    panBy(dx: number, dy: number): void {
      if (!hasFrame()) return;
      current = panBy(current, dx, dy, frame);
    },
    panFrom(start: ZoomState, dx: number, dy: number): void {
      if (!hasFrame()) return;
      current = panBy(start, dx, dy, frame);
    },
    setDragging(value: boolean): void {
      dragging = value;
    },
  };
}

export type ViewerZoom = ReturnType<typeof createViewerZoom>;
