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
  zoomBy(factor: number, point: ZoomPoint | null): void;
  zoomFrom(base: ZoomState, scale: number, point: ZoomPoint | null): void;
  toggle(point: ZoomPoint | null): void;
  panBy(dx: number, dy: number): void;
  panFrom(start: ZoomState, dx: number, dy: number): void;
  setDragging(value: boolean): void;
}

/** Parámetros reactivos de la acción: si cambia la foto se cancela el arrastre. */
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
 */
export function viewerZoomInput(node: HTMLElement, input: ViewerZoomInput) {
  let zoom = input.zoom;
  let source = input.source;
  let gestureBase: ZoomState | null = null;
  let gesturePoint: ZoomPoint = CENTER;
  let drag: { pointerId: number; startX: number; startY: number; state: ZoomState } | null = null;
  let lastClient: { x: number; y: number } | null = null;

  const remember = (clientX: number, clientY: number): void => {
    if (Number.isFinite(clientX) && Number.isFinite(clientY)) lastClient = { x: clientX, y: clientY };
  };

  /** Punto exacto del evento relativo al centro de la caja; `null` si no hay coordenadas. */
  const exactPoint = (clientX?: unknown, clientY?: unknown): ZoomPoint | null => {
    if (typeof clientX !== 'number' || typeof clientY !== 'number') return null;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const rect = node.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    return zoomPointFromClient(clientX, clientY, rect);
  };

  const lastPoint = (): ZoomPoint | null =>
    lastClient ? exactPoint(lastClient.x, lastClient.y) : null;

  const pointFor = (clientX?: unknown, clientY?: unknown): ZoomPoint | null =>
    exactPoint(clientX, clientY) ?? lastPoint();

  const onWheel = (event: WheelEvent): void => {
    remember(event.clientX, event.clientY);
    if (event.ctrlKey || event.metaKey) {
      // Evita el zoom de la página; en WebKitGTK el pellizco llega como Ctrl+rueda.
      event.preventDefault();
      if (gestureBase) return; // en WKWebView el pellizco también emite rueda: no aplicar dos veces
      zoom.zoomBy(wheelZoomFactor(event.deltaY, event.deltaMode), pointFor(event.clientX, event.clientY));
      return;
    }
    if (!zoom.zoomed) return;
    event.preventDefault();
    zoom.panBy(
      -wheelDeltaPixels(event.deltaX, event.deltaMode, node.clientWidth),
      -wheelDeltaPixels(event.deltaY, event.deltaMode, node.clientHeight),
    );
  };

  const onGestureStart = (event: Event): void => {
    const gesture = event as WebKitGestureEvent;
    event.preventDefault();
    gestureBase = zoom.state;
    gesturePoint = pointFor(gesture.clientX, gesture.clientY) ?? CENTER;
  };

  const onGestureChange = (event: Event): void => {
    const gesture = event as WebKitGestureEvent;
    if (!gestureBase) return;
    event.preventDefault();
    const scale = gesture.scale;
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return;
    const point = exactPoint(gesture.clientX, gesture.clientY) ?? gesturePoint;
    zoom.zoomFrom(gestureBase, gestureBase.scale * scale, point);
  };

  const onGestureEnd = (event: Event): void => {
    event.preventDefault();
    gestureBase = null;
    gesturePoint = CENTER;
  };

  const onDoubleClick = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    remember(event.clientX, event.clientY);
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

  /** Cancela arrastre y pellizco en curso (cambio de foto o desmontaje). */
  const cancelInteraction = (): void => {
    releaseDrag();
    gestureBase = null;
    gesturePoint = CENTER;
    lastClient = null;
  };

  const finishDrag = (pointerId: number): void => {
    if (!drag || drag.pointerId !== pointerId) return;
    releaseDrag();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    remember(event.clientX, event.clientY);
    if (!zoom.zoomed || gestureBase || drag) return;
    event.preventDefault();
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      state: zoom.state,
    };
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
    zoom.panFrom(
      drag.state,
      event.clientX - drag.startX,
      event.clientY - drag.startY,
    );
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
