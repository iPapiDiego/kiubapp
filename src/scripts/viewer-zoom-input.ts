import {
  wheelDeltaPixels,
  wheelZoomFactor,
  zoomPointFromClient,
  type ZoomPoint,
  type ZoomState,
} from './viewer-zoom';

/** Contrato mínimo del estado de zoom que consume la acción de entrada. */
export interface ZoomController {
  readonly state: ZoomState;
  readonly zoomed: boolean;
  zoomBy(factor: number, point: ZoomPoint | null, animate?: boolean): void;
  zoomFrom(base: ZoomState, scale: number, point: ZoomPoint | null): void;
  toggle(point: ZoomPoint | null): void;
  panBy(dx: number, dy: number): void;
  panFrom(start: ZoomState, dx: number, dy: number): void;
  setDragging(value: boolean): void;
  cancelAnimation?(): void;
}

/** Parámetros reactivos de la acción: si cambia la foto se cancela todo. */
export interface ViewerZoomInput {
  zoom: ZoomController;
  /** Identidad de la foto visible (el objeto del visor): al cambiar, cancela. */
  source: unknown;
}

interface WebKitGestureEvent extends Event {
  scale?: number;
  clientX?: number;
  clientY?: number;
}

const CENTER: ZoomPoint = { x: 0, y: 0 };

/**
 * Acción Svelte del escenario de la foto: pellizco (gesturestart/gesturechange
 * en WKWebView y rueda con Ctrl/Cmd en WebKitGTK), doble clic, arrastre con
 * captura de puntero y rueda sin modificador para desplazar con zoom activo.
 *
 * Todos los eventos se agrupan en un solo fotograma (requestAnimationFrame) y
 * la caja del escenario se mide una vez: durante el gesto solo cambia la
 * transformación de la foto.
 */
export function viewerZoomInput(node: HTMLElement, input: ViewerZoomInput) {
  let zoom = input.zoom;
  let source = input.source;
  let gestureBase: ZoomState | null = null;
  let gesturePoint: ZoomPoint = CENTER;
  let gestureScale: number | null = null;
  let drag: { pointerId: number; startX: number; startY: number; state: ZoomState } | null = null;
  let dragX = 0;
  let dragY = 0;
  let lastClient: { x: number; y: number } | null = null;
  let frame: number | null = null;
  let wheelFactor = 1;
  let wheelPoint: ZoomPoint | null = null;
  let panDX = 0;
  let panDY = 0;
  let cachedRect: { left: number; top: number; width: number; height: number } | null = null;
  let rectDirty = true;

  const invalidateRect = (): void => { rectDirty = true; };

  const stageRect = () => {
    if (!rectDirty && cachedRect) return cachedRect;
    const rect = node.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    cachedRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    rectDirty = false;
    return cachedRect;
  };

  const remember = (clientX: number, clientY: number): void => {
    if (Number.isFinite(clientX) && Number.isFinite(clientY)) lastClient = { x: clientX, y: clientY };
  };

  /** Punto del evento relativo al centro del escenario; `null` si no hay coordenadas. */
  const exactPoint = (clientX?: unknown, clientY?: unknown): ZoomPoint | null => {
    if (typeof clientX !== 'number' || typeof clientY !== 'number') return null;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const rect = stageRect();
    if (!rect) return null;
    return zoomPointFromClient(clientX, clientY, rect);
  };

  const lastPoint = (): ZoomPoint | null =>
    lastClient ? exactPoint(lastClient.x, lastClient.y) : null;

  const pointFor = (clientX?: unknown, clientY?: unknown): ZoomPoint | null =>
    exactPoint(clientX, clientY) ?? lastPoint();

  /** Aplica todo lo pendiente una sola vez por fotograma. */
  const runFrame = (): void => {
    if (gestureBase && gestureScale !== null) {
      const base = gestureBase;
      const scale = gestureScale;
      gestureScale = null;
      zoom.zoomFrom(base, base.scale * scale, gesturePoint);
    }
    if (wheelFactor !== 1) {
      const factor = wheelFactor;
      wheelFactor = 1;
      const point = wheelPoint;
      wheelPoint = null;
      zoom.zoomBy(factor, point);
    }
    if (panDX !== 0 || panDY !== 0) {
      const dx = panDX;
      const dy = panDY;
      panDX = 0;
      panDY = 0;
      zoom.panBy(dx, dy);
    }
    if (drag) {
      zoom.panFrom(drag.state, dragX - drag.startX, dragY - drag.startY);
    }
  };

  const schedule = (): void => {
    if (frame !== null) return;
    if (typeof requestAnimationFrame !== 'function') {
      runFrame();
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = null;
      runFrame();
    });
  };

  const flush = (): void => {
    if (frame !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      frame = null;
    }
    runFrame();
  };

  const stopTransition = (): void => {
    zoom.cancelAnimation?.();
  };

  const onWheel = (event: WheelEvent): void => {
    remember(event.clientX, event.clientY);
    if (event.ctrlKey || event.metaKey) {
      // Evita el zoom de la página; en WebKitGTK el pellizco llega como Ctrl+rueda.
      event.preventDefault();
      if (gestureBase) return; // en WKWebView el pellizco también emite rueda: no aplicar dos veces
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      if (factor === 1) return;
      stopTransition();
      wheelFactor *= factor;
      wheelPoint = pointFor(event.clientX, event.clientY);
      schedule();
      return;
    }
    if (!zoom.zoomed) return;
    event.preventDefault();
    stopTransition();
    panDX += -wheelDeltaPixels(event.deltaX, event.deltaMode, node.clientWidth);
    panDY += -wheelDeltaPixels(event.deltaY, event.deltaMode, node.clientHeight);
    schedule();
  };

  const onGestureStart = (event: Event): void => {
    const gesture = event as WebKitGestureEvent;
    event.preventDefault();
    flush();
    stopTransition();
    gestureBase = zoom.state;
    gestureScale = null;
    gesturePoint = pointFor(gesture.clientX, gesture.clientY) ?? CENTER;
  };

  const onGestureChange = (event: Event): void => {
    const gesture = event as WebKitGestureEvent;
    if (!gestureBase) return;
    event.preventDefault();
    const scale = gesture.scale;
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return;
    gesturePoint = exactPoint(gesture.clientX, gesture.clientY) ?? gesturePoint;
    gestureScale = scale;
    schedule();
  };

  const onGestureEnd = (event: Event): void => {
    event.preventDefault();
    flush();
    gestureBase = null;
    gestureScale = null;
    gesturePoint = CENTER;
  };

  const onDoubleClick = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    remember(event.clientX, event.clientY);
    stopTransition();
    zoom.toggle(pointFor(event.clientX, event.clientY));
  };

  const releaseDrag = (): void => {
    if (!drag) return;
    const pointerId = drag.pointerId;
    drag = null;
    zoom.setDragging(false);
    try {
      if (node.hasPointerCapture(pointerId)) node.releasePointerCapture(pointerId);
    } catch {
      // El puntero ya no existe.
    }
  };

  /** Cancela arrastre, gesto, rueda pendiente y fotogramas (cambio de foto o desmontaje). */
  const cancelInteraction = (): void => {
    if (frame !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      frame = null;
    }
    wheelFactor = 1;
    wheelPoint = null;
    panDX = 0;
    panDY = 0;
    gestureScale = null;
    releaseDrag();
    gestureBase = null;
    gesturePoint = CENTER;
    lastClient = null;
    rectDirty = true;
  };

  const finishDrag = (pointerId: number): void => {
    if (!drag || drag.pointerId !== pointerId) return;
    flush();
    releaseDrag();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    remember(event.clientX, event.clientY);
    if (!zoom.zoomed || gestureBase || drag) return;
    event.preventDefault();
    flush();
    stopTransition();
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      state: zoom.state,
    };
    dragX = event.clientX;
    dragY = event.clientY;
    zoom.setDragging(true);
    try {
      node.setPointerCapture(event.pointerId);
    } catch {
      // Captura no disponible: el arrastre sigue mientras el puntero esté encima.
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    remember(event.clientX, event.clientY);
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    dragX = event.clientX;
    dragY = event.clientY;
    schedule();
  };

  const onPointerUp = (event: PointerEvent): void => {
    finishDrag(event.pointerId);
  };

  const onLostCapture = (event: PointerEvent): void => {
    finishDrag(event.pointerId);
  };

  const onDragStart = (event: DragEvent): void => {
    event.preventDefault();
  };

  node.addEventListener('wheel', onWheel, { passive: false });
  node.addEventListener('gesturestart', onGestureStart, { passive: false });
  node.addEventListener('gesturechange', onGestureChange, { passive: false });
  node.addEventListener('gestureend', onGestureEnd, { passive: false });
  node.addEventListener('dblclick', onDoubleClick);
  node.addEventListener('pointerdown', onPointerDown);
  node.addEventListener('pointermove', onPointerMove);
  node.addEventListener('pointerup', onPointerUp);
  node.addEventListener('pointercancel', onPointerUp);
  node.addEventListener('lostpointercapture', onLostCapture);
  node.addEventListener('dragstart', onDragStart);

  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWindow) {
    window.addEventListener('resize', invalidateRect);
    window.addEventListener('scroll', invalidateRect, true);
  }
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(invalidateRect) : null;
  resizeObserver?.observe(node);

  return {
    update(next: ViewerZoomInput): void {
      if (next.source !== source) {
        source = next.source;
        cancelInteraction();
      }
      zoom = next.zoom;
    },
    destroy(): void {
      cancelInteraction();
      resizeObserver?.disconnect();
      if (hasWindow) {
        window.removeEventListener('resize', invalidateRect);
        window.removeEventListener('scroll', invalidateRect, true);
      }
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('gesturestart', onGestureStart);
      node.removeEventListener('gesturechange', onGestureChange);
      node.removeEventListener('gestureend', onGestureEnd);
      node.removeEventListener('dblclick', onDoubleClick);
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', onPointerUp);
      node.removeEventListener('pointercancel', onPointerUp);
      node.removeEventListener('lostpointercapture', onLostCapture);
      node.removeEventListener('dragstart', onDragStart);
    },
  };
}
