/**
 * Matemática pura del zoom del visor de imágenes: límites, zoom centrado en un
 * punto y topes de desplazamiento. Sin DOM ni estado reactivo.
 */
export interface ZoomState {
  scale: number;
  /** Desplazamiento horizontal en px desde el centro de la foto. */
  x: number;
  /** Desplazamiento vertical en px desde el centro de la foto. */
  y: number;
}

export interface ZoomSize {
  width: number;
  height: number;
}

/** Punto de enfoque relativo al centro de la foto (px). */
export interface ZoomPoint {
  x: number;
  y: number;
}

export interface ZoomRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Geometría del visor: `fit` es la foto ajustada a la ventana (1x) y `max` es
 * el escenario fijo disponible (80vw × 70vh), donde se recorta la foto
 * ampliada. El escenario no cambia con el zoom: solo se transforma la imagen.
 */
export interface ZoomFrame {
  fit: ZoomSize;
  max: ZoomSize;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
/** Doble clic: alterna entre 1x y este valor. */
export const DOUBLE_CLICK_ZOOM = 2.5;
/** Paso multiplicativo de botones y teclas + / -. */
export const ZOOM_STEP = 1.5;
/** Duración de la transición de botones, teclado, doble clic y restablecer. */
export const ZOOM_TRANSITION_MS = 200;
/** Sensibilidad de la rueda y del pellizco (escala exponencial por px). */
export const WHEEL_ZOOM_SPEED = 0.002;
const MIN_WHEEL_FACTOR = 0.5;
const MAX_WHEEL_FACTOR = 2;
const EPSILON = 0.001;
const LINE_HEIGHT_PX = 16;
const DEFAULT_PAGE_PX = 800;

/** Estado neutro: foto ajustada a la ventana, sin desplazamiento. */
export function identityZoom(): ZoomState {
  return { scale: MIN_ZOOM, x: 0, y: 0 };
}

/** Limita la escala a [1, 5]; un valor inválido cae a 1x. */
export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return scale === Number.POSITIVE_INFINITY ? MAX_ZOOM : MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

function safeLength(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function safeSize(size: ZoomSize | undefined): ZoomSize {
  return {
    width: safeLength(size?.width ?? 0),
    height: safeLength(size?.height ?? 0),
  };
}

/**
 * Topes de desplazamiento por eje: `max(0, (foto * escala - escenario) / 2)`.
 * El escenario es el área fija disponible: si la foto ampliada no lo cubre se
 * queda centrada (sin huecos que arrastrar) y si lo cubre se llega justo al
 * borde. A 1x el centro es único.
 */
export function clampPan(state: ZoomState, frame: ZoomFrame): ZoomState {
  const scale = clampScale(state.scale);
  const fit = safeSize(frame.fit);
  const stage = safeSize(frame.max);
  const maxX = Math.max(0, (fit.width * scale - stage.width) / 2);
  const maxY = Math.max(0, (fit.height * scale - stage.height) / 2);
  const x = Number.isFinite(state.x) ? state.x : 0;
  const y = Number.isFinite(state.y) ? state.y : 0;
  return {
    scale,
    x: clampOffset(x, maxX),
    y: clampOffset(y, maxY),
  };
}

/** Interpola dos estados de zoom para la transición corta (0 = inicio, 1 = fin). */
export function interpolateZoom(from: ZoomState, to: ZoomState, progress: number): ZoomState {
  const t = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return {
    scale: clampScale(from.scale + (clampScale(to.scale) - clampScale(from.scale)) * t),
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  };
}

/** Limita el desplazamiento y normaliza el -0 a 0. */
function clampOffset(value: number, max: number): number {
  const clamped = Math.min(max, Math.max(-max, value));
  return clamped === 0 ? 0 : clamped;
}

/** `true` si hay zoom por encima de 1x (con margen para redondeos). */
export function isZoomed(state: ZoomState): boolean {
  return clampScale(state.scale) > MIN_ZOOM + EPSILON;
}

/** Porcentaje entero que se muestra en el botón de restablecer. */
export function zoomPercent(state: ZoomState): number {
  return Math.round(clampScale(state.scale) * 100);
}

/**
 * Cambia a `targetScale` intentando dejar bajo el puntero el mismo punto de la
 * foto y respetando los topes de cada eje. `point` es relativo al centro de la
 * foto; `null` centra el zoom. El centro del escenario no se mueve: el
 * escenario crece simétrico alrededor suyo.
 */
export function zoomAt(
  state: ZoomState,
  targetScale: number,
  point: ZoomPoint | null,
  frame: ZoomFrame,
): ZoomState {
  const current = clampPan(state, frame);
  const nextScale = clampScale(targetScale);
  if (Math.abs(nextScale - current.scale) < 1e-9) return current;
  const ratio = nextScale / current.scale;
  const px = point && Number.isFinite(point.x) ? point.x : 0;
  const py = point && Number.isFinite(point.y) ? point.y : 0;
  return clampPan({
    scale: nextScale,
    x: px - ratio * (px - current.x),
    y: py - ratio * (py - current.y),
  }, frame);
}

/** Multiplica la escala actual por `factor` (rueda, pellizco o botones). */
export function zoomBy(
  state: ZoomState,
  factor: number,
  point: ZoomPoint | null,
  frame: ZoomFrame,
): ZoomState {
  const current = clampPan(state, frame);
  if (!Number.isFinite(factor) || factor <= 0) return current;
  return zoomAt(current, current.scale * factor, point, frame);
}

/** Fija una escala absoluta (pellizco acumulado); alias de `zoomAt`. */
export function zoomTo(
  state: ZoomState,
  scale: number,
  point: ZoomPoint | null,
  frame: ZoomFrame,
): ZoomState {
  return zoomAt(state, scale, point, frame);
}

/** Doble clic: de 1x a 2,5x en el punto pulsado, o de vuelta a 1x. */
export function toggleZoom(state: ZoomState, point: ZoomPoint | null, frame: ZoomFrame): ZoomState {
  if (isZoomed(clampPan(state, frame))) return identityZoom();
  return zoomAt(state, DOUBLE_CLICK_ZOOM, point, frame);
}

/** Desplaza `dx`/`dy` píxeles respetando los topes; a 1x no mueve nada. */
export function panBy(
  state: ZoomState,
  dx: number,
  dy: number,
  frame: ZoomFrame,
): ZoomState {
  const current = clampPan(state, frame);
  if (!isZoomed(current)) return identityZoom();
  return clampPan({
    scale: current.scale,
    x: current.x + (Number.isFinite(dx) ? dx : 0),
    y: current.y + (Number.isFinite(dy) ? dy : 0),
  }, frame);
}

/** Punto del evento relativo al centro de la caja visible (sin transformar). */
export function zoomPointFromClient(clientX: number, clientY: number, rect: ZoomRect): ZoomPoint {
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  return {
    x: Number.isFinite(clientX) ? clientX - centerX : 0,
    y: Number.isFinite(clientY) ? clientY - centerY : 0,
  };
}

/** Delta de rueda en píxeles, venga en píxeles, líneas o páginas. */
export function wheelDeltaPixels(delta: number, deltaMode = 0, pageSize = DEFAULT_PAGE_PX): number {
  if (!Number.isFinite(delta)) return 0;
  if (deltaMode === 1) return delta * LINE_HEIGHT_PX;
  if (deltaMode === 2) return delta * (Number.isFinite(pageSize) && pageSize > 0 ? pageSize : DEFAULT_PAGE_PX);
  return delta;
}

/**
 * Factor de zoom para un evento de rueda con Ctrl/Cmd: rueda hacia arriba
 * (delta negativo) acerca; el resultado se limita por evento para evitar saltos.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const pixels = wheelDeltaPixels(deltaY, deltaMode);
  if (pixels === 0) return 1;
  const factor = Math.exp(-pixels * WHEEL_ZOOM_SPEED);
  return Math.min(MAX_WHEEL_FACTOR, Math.max(MIN_WHEEL_FACTOR, factor));
}
