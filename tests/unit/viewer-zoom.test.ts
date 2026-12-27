import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import {
  clampPan, clampScale, DOUBLE_CLICK_ZOOM, identityZoom, isZoomed, MAX_ZOOM, MIN_ZOOM, panBy,
  toggleZoom, wheelDeltaPixels, wheelZoomFactor, zoomAt, zoomBy, zoomPercent, zoomPointFromClient,
  zoomStageSize, zoomTo, ZOOM_STEP, type ZoomFrame, type ZoomPoint, type ZoomSize, type ZoomState,
} from '../../src/scripts/viewer-zoom';
import { viewerZoomInput, type ZoomController } from '../../src/scripts/viewer-zoom-input';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const SVELTE_CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/index-client.js')).href;
const ZOOM_URL = pathToFileURL(resolve(ROOT, 'src/scripts/viewer-zoom.ts')).href;
const HARNESS_SOURCE = `
export { flush as flushSync } from 'svelte/internal/client';
export function createHarness(createZoom, initial) {
  const geometry = $state({
    fit: { width: initial.fit.width, height: initial.fit.height },
    max: { width: initial.max.width, height: initial.max.height },
  });
  const zoom = createZoom();
  let runs = 0;
  const stop = $effect.root(() => {
    $effect(() => {
      runs += 1;
      zoom.setFrame({
        fit: { width: geometry.fit.width, height: geometry.fit.height },
        max: { width: geometry.max.width, height: geometry.max.height },
      });
    });
  });
  return { zoom, get runs() { return runs; }, stop() { stop(); },
    setGeometry(fit, max) {
      geometry.fit = { width: fit.width, height: fit.height };
      geometry.max = { width: max.width, height: max.height };
    } };
}`;

interface ZoomApi {
  readonly scale: number; readonly transform: string; readonly state: ZoomState;
  setFrame(frame: ZoomFrame): void; zoomBy(factor: number, point: ZoomPoint | null): void;
  panBy(dx: number, dy: number): void; panFrom(start: ZoomState, dx: number, dy: number): void;
}
interface ZoomHarness {
  readonly zoom: ZoomApi; readonly runs: number;
  setGeometry(fit: ZoomSize, max: ZoomSize): void; stop(): void;
}
interface ZoomRuntime {
  state: { createViewerZoom(): ZoomApi };
  harness: { flushSync(): void; createHarness(createZoom: () => ZoomApi, initial: ZoomFrame): ZoomHarness };
}

async function loadZoomRuntime(): Promise<ZoomRuntime> {
  const compile = async (source: string, filename: string, replace: Record<string, string>) => {
    const ts = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
    let js = compileModule(ts, { filename, generate: 'client' }).js.code;
    for (const [from, to] of Object.entries(replace)) {
      js = js.replaceAll(`'${from}'`, JSON.stringify(to)).replaceAll(`"${from}"`, JSON.stringify(to));
    }
    return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  };
  const state = await compile(
    read('src/scripts/viewer-zoom-state.svelte.ts'), 'viewer-zoom-state.svelte.js',
    { 'svelte/internal/client': CLIENT_URL, 'svelte': SVELTE_CLIENT_URL, './viewer-zoom': ZOOM_URL },
  ) as ZoomRuntime['state'];
  const harness = await compile(
    HARNESS_SOURCE, 'viewer-zoom-harness.svelte.js', { 'svelte/internal/client': CLIENT_URL },
  ) as ZoomRuntime['harness'];
  return { state, harness };
}

/** Foto mediana: 600×400 con ventana de 1200×800 (máximo 960×560). */
const FRAME: ZoomFrame = { fit: { width: 600, height: 400 }, max: { width: 960, height: 560 } };
/** Captura vertical 1080×2400 en ventana ancha 1200×800: 252×560. */
const VERTICAL: ZoomFrame = { fit: { width: 252, height: 560 }, max: { width: 960, height: 560 } };
/** Foto pequeña 200×150 en ventana 1200×800. */
const SMALL: ZoomFrame = { fit: { width: 200, height: 150 }, max: { width: 960, height: 560 } };
/** Foto muy pequeña 100×80 en ventana 1200×800. */
const TINY: ZoomFrame = { fit: { width: 100, height: 80 }, max: { width: 960, height: 560 } };
/** Foto grande apaisada que ya llena el alto a 1x (747×560). */
const HORIZONTAL: ZoomFrame = { fit: { width: 747, height: 560 }, max: { width: 960, height: 560 } };
/** Foto ancha y baja: 936×200. */
const WIDE_LOW: ZoomFrame = { fit: { width: 936, height: 200 }, max: { width: 960, height: 560 } };

/** Punto de la foto bajo el puntero: coordenada local relativa al centro. */
function underPointer(state: ZoomState, point: ZoomPoint): ZoomPoint {
  return {
    x: (point.x - state.x) / state.scale,
    y: (point.y - state.y) / state.scale,
  };
}

describe('zoom del visor: matemática pura', () => {
  test('límites entre 1x y 5x', () => {
    expect(MIN_ZOOM).toBe(1);
    expect(MAX_ZOOM).toBe(5);
    expect(DOUBLE_CLICK_ZOOM).toBe(2.5);
    expect(ZOOM_STEP).toBeGreaterThan(1);
    expect(clampScale(0.2)).toBe(1);
    expect(clampScale(1)).toBe(1);
    expect(clampScale(2.5)).toBe(2.5);
    expect(clampScale(5.5)).toBe(5);
    expect(clampScale(Number.NaN)).toBe(1);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(5);
    expect(clampScale(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(identityZoom()).toEqual({ scale: 1, x: 0, y: 0 });
    expect(isZoomed(identityZoom())).toBe(false);
    expect(isZoomed({ scale: 1.5, x: 0, y: 0 })).toBe(true);
    expect(isZoomed({ scale: 1.0005, x: 0, y: 0 })).toBe(false);
  });

  test('el zoom queda centrado en el punto pulsado', () => {
    const point = { x: 100, y: -60 };
    const before = identityZoom();
    const next = zoomAt(before, 2.5, point, FRAME);
    expect(next.scale).toBe(2.5);
    expect(next.x).toBeCloseTo(-150);
    expect(next.y).toBeCloseTo(90);
    const anchor = underPointer(before, point);
    const after = underPointer(next, point);
    expect(after.x).toBeCloseTo(anchor.x);
    expect(after.y).toBeCloseTo(anchor.y);

    const wider = zoomAt(next, 4, point, FRAME);
    const widerAnchor = underPointer(wider, point);
    expect(widerAnchor.x).toBeCloseTo(anchor.x);
    expect(widerAnchor.y).toBeCloseTo(anchor.y);

    // Sin punto (botones o teclas) el zoom va al centro: no mueve la foto.
    const centered = zoomBy(identityZoom(), ZOOM_STEP, null, FRAME);
    expect(centered).toEqual({ scale: ZOOM_STEP, x: 0, y: 0 });
    const centeredZoomed = zoomBy({ scale: 2, x: 80, y: -40 }, 2, null, FRAME);
    expect(centeredZoomed).toEqual({ scale: 4, x: 160, y: -80 });
    expect(zoomTo(identityZoom(), 2, null, FRAME)).toEqual({ scale: 2, x: 0, y: 0 });
  });

  test('los topes de desplazamiento impiden perder la foto o dejar huecos', () => {
    expect(clampPan({ scale: 1, x: 80, y: -80 }, VERTICAL)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(clampPan({ scale: 2.5, x: 9999, y: -9999 }, VERTICAL)).toEqual({ scale: 2.5, x: 0, y: -420 });
    expect(clampPan({ scale: 5, x: Number.NaN, y: Number.NaN }, VERTICAL)).toEqual({ scale: 5, x: 0, y: 0 });

    // Un punto fuera de la caja se recorta al tope de su escala.
    const edge = zoomAt(identityZoom(), 2, { x: 500, y: 0 }, HORIZONTAL);
    expect(edge.x).toBe(-267);
    expect(edge.y).toBe(0);
    expect(Math.abs(edge.x)).toBeLessThanOrEqual(267);

    // Volver a 1x siempre deja el centro limpio.
    const reset = zoomAt({ scale: 2.5, x: 200, y: -150 }, 1, { x: 150, y: 0 }, VERTICAL);
    expect(reset).toEqual({ scale: 1, x: 0, y: 0 });
  });

  test('arrastrar desplaza con topes y a 1x no mueve nada', () => {
    const zoomed = { scale: 2, x: 0, y: 0 };
    expect(panBy(zoomed, 150, -100, FRAME)).toEqual({ scale: 2, x: 120, y: -100 });
    expect(panBy(zoomed, 999, -999, FRAME)).toEqual({ scale: 2, x: 120, y: -120 });
    expect(panBy(zoomed, -999, 999, FRAME)).toEqual({ scale: 2, x: -120, y: 120 });
    expect(panBy(identityZoom(), 50, 50, FRAME)).toEqual({ scale: 1, x: 0, y: 0 });

    const start = { scale: 2.5, x: 20, y: -30 };
    const dragged = panBy(start, 30, -10, FRAME);
    expect(dragged).toEqual({ scale: 2.5, x: 50, y: -40 });
  });

  test('doble clic alterna entre 1x y 2,5x en el punto', () => {
    const point = { x: -80, y: 40 };
    const first = toggleZoom(identityZoom(), point, FRAME);
    expect(first.scale).toBe(2.5);
    expect(underPointer(first, point)).toEqual(underPointer(identityZoom(), point));
    expect(toggleZoom(first, point, FRAME)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(toggleZoom({ scale: 1.5, x: 30, y: 20 }, point, FRAME)).toEqual({ scale: 1, x: 0, y: 0 });
  });

  test('factores de rueda, pasos y porcentaje', () => {
    expect(wheelDeltaPixels(12)).toBe(12);
    expect(wheelDeltaPixels(3, 1)).toBe(48);
    expect(wheelDeltaPixels(2, 2, 500)).toBe(1000);
    expect(wheelDeltaPixels(Number.NaN)).toBe(0);
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(-100)).toBeCloseTo(Math.exp(0.2), 5);
    expect(wheelZoomFactor(100)).toBeCloseTo(Math.exp(-0.2), 5);
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(Math.exp(0.096), 5);
    expect(wheelZoomFactor(-100) > 1).toBe(true);
    expect(wheelZoomFactor(100) < 1).toBe(true);
    expect(wheelZoomFactor(-100)).toBeGreaterThan(wheelZoomFactor(-10));
    expect(wheelZoomFactor(10)).toBeGreaterThan(wheelZoomFactor(100));
    expect(wheelZoomFactor(-10000)).toBe(2);
    expect(wheelZoomFactor(10000)).toBe(0.5);

    expect(zoomPercent(identityZoom())).toBe(100);
    expect(zoomPercent({ scale: 2.5, x: 0, y: 0 })).toBe(250);
    expect(zoomPercent({ scale: 1.334, x: 0, y: 0 })).toBe(133);
    expect(zoomPercent({ scale: 12, x: 0, y: 0 })).toBe(500);
  });

  test('zoomBy respeta los límites y rechaza factores inválidos', () => {
    expect(zoomBy(identityZoom(), 10, null, FRAME)).toEqual({ scale: 5, x: 0, y: 0 });
    expect(zoomBy({ scale: 4, x: 100, y: 0 }, 2, null, FRAME).scale).toBe(5);
    expect(zoomBy({ scale: 2, x: 100, y: 50 }, 0.01, null, FRAME)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(zoomBy({ scale: 2, x: 50, y: 20 }, Number.NaN, null, FRAME)).toEqual({ scale: 2, x: 50, y: 20 });
    expect(zoomBy({ scale: 2, x: 50, y: 20 }, 0, null, FRAME)).toEqual({ scale: 2, x: 50, y: 20 });
    expect(zoomBy(identityZoom(), ZOOM_STEP, null, FRAME).scale).toBeCloseTo(1.5);
    expect(zoomBy({ scale: 1.5, x: 0, y: 0 }, 1 / ZOOM_STEP, null, FRAME).scale).toBeCloseTo(1);
  });

  test('el punto del cliente se mide desde el centro de la caja', () => {
    const rect = { left: 100, top: 50, width: 400, height: 300 };
    expect(zoomPointFromClient(300, 200, rect)).toEqual({ x: 0, y: 0 });
    expect(zoomPointFromClient(400, 250, rect)).toEqual({ x: 100, y: 50 });
    expect(zoomPointFromClient(Number.NaN, 200, rect)).toEqual({ x: 0, y: 0 });
  });
});

describe('zoom del visor: escenario separado de la foto ajustada', () => {
  test('foto vertical en ventana ancha: el escenario crece a lo ancho hasta el máximo', () => {
    expect(zoomStageSize(VERTICAL.fit, 1, VERTICAL.max)).toEqual({ width: 252, height: 560 });
    expect(zoomStageSize(VERTICAL.fit, 2.5, VERTICAL.max)).toEqual({ width: 630, height: 560 });
    expect(zoomStageSize(VERTICAL.fit, 4, VERTICAL.max)).toEqual({ width: 960, height: 560 });
    expect(zoomStageSize(VERTICAL.fit, 5, VERTICAL.max)).toEqual({ width: 960, height: 560 });
    // Solo hay desplazamiento vertical: a lo ancho la foto llena el escenario.
    expect(clampPan({ scale: 2.5, x: 999, y: -999 }, VERTICAL)).toEqual({ scale: 2.5, x: 0, y: -420 });
  });

  test('foto pequeña: el escenario crece con ella y topa en 80vw×70vh', () => {
    expect(zoomStageSize(SMALL.fit, 1, SMALL.max)).toEqual({ width: 200, height: 150 });
    expect(zoomStageSize(SMALL.fit, 2, SMALL.max)).toEqual({ width: 400, height: 300 });
    expect(zoomStageSize(SMALL.fit, 5, SMALL.max)).toEqual({ width: 960, height: 560 });
    expect(clampPan({ scale: 2, x: 99, y: -99 }, SMALL)).toEqual({ scale: 2, x: 0, y: 0 });
    expect(clampPan({ scale: 5, x: 999, y: -999 }, SMALL)).toEqual({ scale: 5, x: 20, y: -95 });

    expect(zoomStageSize(TINY.fit, 5, TINY.max)).toEqual({ width: 500, height: 400 });
    expect(clampPan({ scale: 5, x: 50, y: 50 }, TINY)).toEqual({ scale: 5, x: 0, y: 0 });
  });

  test('tope por eje independiente con foto ancha y baja', () => {
    expect(zoomStageSize(WIDE_LOW.fit, 2, WIDE_LOW.max)).toEqual({ width: 960, height: 400 });
    // Ancho topado (1872 - 960)/2 = 456; alto completo, sin desplazamiento.
    expect(clampPan({ scale: 2, x: 500, y: 50 }, WIDE_LOW)).toEqual({ scale: 2, x: 456, y: 0 });
    expect(clampPan({ scale: 2, x: -500, y: -50 }, WIDE_LOW)).toEqual({ scale: 2, x: -456, y: 0 });
  });

  test('el punto bajo el puntero no se mueve al crecer el escenario', () => {
    // Vertical 252×560: de 2x a 3x el escenario crece de 504 a 756 de ancho.
    const before = zoomStageSize(VERTICAL.fit, 2, VERTICAL.max);
    const after = zoomStageSize(VERTICAL.fit, 3, VERTICAL.max);
    expect(after.width).toBeGreaterThan(before.width);
    expect(after.height).toBe(before.height);
    const point = { x: 0, y: 50 };
    const start: ZoomState = { scale: 2, x: 0, y: 0 };
    const next = zoomAt(start, 3, point, VERTICAL);
    expect(next).toEqual({ scale: 3, x: 0, y: -25 });
    expect(underPointer(next, point).y).toBeCloseTo(underPointer(start, point).y);

    // Pequeña 200×150: de 4x a 5x el escenario crece de 800 a 960 de ancho.
    const smallBefore = zoomStageSize(SMALL.fit, 4, SMALL.max);
    const smallAfter = zoomStageSize(SMALL.fit, 5, SMALL.max);
    expect(smallAfter.width).toBeGreaterThan(smallBefore.width);
    const p = { x: 50, y: 20 };
    const smallStart: ZoomState = { scale: 4, x: 0, y: 0 };
    const smallNext = zoomAt(smallStart, 5, p, SMALL);
    expect(smallNext).toEqual({ scale: 5, x: -12.5, y: -5 });
    expect(underPointer(smallNext, p).x).toBeCloseTo(underPointer(smallStart, p).x);
    expect(underPointer(smallNext, p).y).toBeCloseTo(underPointer(smallStart, p).y);

    // El centro del escenario no se mueve: sin punto, el desplazamiento es 0.
    expect(zoomAt(identityZoom(), 2.5, null, VERTICAL)).toEqual({ scale: 2.5, x: 0, y: 0 });
  });

  test('cambiar el tamaño de la ventana recalcula los topes con zoom activo', () => {
    const active: ZoomState = { scale: 3, x: 0, y: 500 };
    expect(clampPan(active, VERTICAL)).toEqual({ scale: 3, x: 0, y: 500 });
    // Ventana más baja: la foto se ajusta a 126×280, máximo 640×280.
    const resized: ZoomFrame = {
      fit: { width: 126, height: 280 },
      max: { width: 640, height: 280 },
    };
    expect(zoomStageSize(resized.fit, 3, resized.max)).toEqual({ width: 378, height: 280 });
    expect(clampPan(active, resized)).toEqual({ scale: 3, x: 0, y: 280 });
    // Si el desplazamiento cabe en los topes nuevos, se conserva.
    expect(clampPan({ scale: 3, x: 0, y: 120 }, resized)).toEqual({ scale: 3, x: 0, y: 120 });
  });

  test('a 1x el escenario es la foto ajustada y no hay desplazamiento', () => {
    for (const frame of [FRAME, VERTICAL, SMALL, TINY, HORIZONTAL, WIDE_LOW]) {
      expect(zoomStageSize(frame.fit, 1, frame.max)).toEqual(frame.fit);
      expect(clampPan({ scale: 1, x: 99, y: -99 }, frame)).toEqual({ scale: 1, x: 0, y: 0 });
    }
  });
});

describe('zoom del visor: reactividad real de Svelte en setFrame', () => {
  test('el efecto de geometría corre una vez por cambio, no al ampliar ni al arrastrar, y recalcula topes', async () => {
    const runtime = await loadZoomRuntime();
    const harness = runtime.harness.createHarness(runtime.state.createViewerZoom, VERTICAL);
    try {
      runtime.harness.flushSync();
      expect(harness.runs).toBe(1);
      expect(harness.zoom.scale).toBe(1);

      harness.zoom.zoomBy(1.5, null);
      runtime.harness.flushSync();
      expect(harness.zoom.scale).toBe(1.5);
      expect(harness.runs).toBe(1);

      harness.zoom.panBy(0, -120);
      harness.zoom.panFrom(harness.zoom.state, 0, -30);
      runtime.harness.flushSync();
      expect(harness.zoom.state.y).toBe(-140);
      expect(harness.runs).toBe(1);

      // Ventana más baja: el escenario y los topes se recalculan una sola vez.
      harness.setGeometry({ width: 126, height: 280 }, { width: 640, height: 280 });
      runtime.harness.flushSync();
      expect(harness.runs).toBe(2);
      expect(harness.zoom.scale).toBe(1.5);
      expect(harness.zoom.state.y).toBe(-70);

      // Otro cambio sin recorte distinto no reejecuta el efecto en bucle.
      harness.setGeometry({ width: 126, height: 300 }, { width: 640, height: 280 });
      runtime.harness.flushSync();
      expect(harness.runs).toBe(3);
      expect(harness.zoom.state.y).toBe(-70);

      // Cambio de geometría que vuelve a recortar: una ejecución, no dos.
      harness.setGeometry({ width: 126, height: 200 }, { width: 640, height: 200 });
      runtime.harness.flushSync();
      expect(harness.runs).toBe(4);
      expect(harness.zoom.state.y).toBe(-50);
    } finally {
      harness.stop();
    }
  });
});

describe('zoom del visor: integración en la interfaz', () => {
  test('MediaViewer crece el escenario centrado y fija pie, botones y ×', () => {
    const viewer = read('src/components/whatsapp/conversation/MediaViewer.svelte');
    expect(viewer).toContain("from '../../../scripts/viewer-zoom-state.svelte'");
    expect(viewer).toContain("from '../../../scripts/viewer-zoom-input'");
    expect(viewer).toContain('zoomStageSize');
    expect(viewer).toContain('VIEWER_MAX_WIDTH_RATIO');
    expect(viewer).toContain('VIEWER_MAX_HEIGHT_RATIO');
    expect(viewer).toContain('zoomStageSize(fit, zoom.scale, maxSize)');
    expect(viewer).toContain('zoom.setFrame({');
    expect(viewer).toContain('use:viewerZoomInput={viewerZoomArgs}');
    expect(viewer).toContain('const viewerZoomArgs = $derived({ zoom, source: mediaUi.viewer });');
    expect(viewer).toContain('data-viewer-stage="true"');
    expect(viewer).toContain('data-zoom-scale={zoom.scale}');
    expect(viewer).toContain('transform: ${zoom.transform}');
    expect(viewer).toContain('absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2');
    expect(viewer).toContain('style={frameStyle}');
    expect(viewer).toContain('style={stageStyle}');
    expect(viewer).toContain('z-20');
    expect(viewer).toContain('relative z-10 flex flex-wrap');
    expect(viewer).toContain('aria-label="Alejar"');
    expect(viewer).toContain('aria-label="Acercar"');
    expect(viewer).toContain('Restablecer zoom');
    expect(viewer).toContain('focus-visible:outline-2');
    expect(viewer).toContain('focus-visible:outline-primary');
    expect(viewer).toContain('role="group"');
    expect(viewer).toContain('aria-label="Zoom de la imagen"');
    expect(viewer).toContain("event.key === '+'");
    expect(viewer).toContain("event.key === '-'");
    expect(viewer).toContain("event.key === '0'");
    expect(viewer).toContain('zoom.reset()');
    expect(viewer).toContain('!isVideo');
    expect(viewer).toContain('touch-none');
    expect(viewer).not.toContain('transition-transform');
    expect(viewer).toContain('<ViewerNav />');
    // El foco atrapado y Esc siguen intactos.
    expect(viewer).toContain('cycleFocusIndex');
    expect(viewer).toContain("event.key === 'Escape'");
    expect(viewer).toContain('aria-modal="true"');
  });

  test('la entrada cubre pellizco WKWebView, rueda con Ctrl/Meta, doble clic y arrastre', () => {
    const input = read('src/scripts/viewer-zoom-input.ts');
    expect(input).toContain("'gesturestart'");
    expect(input).toContain("'gesturechange'");
    expect(input).toContain("'gestureend'");
    expect(input).toContain('event.preventDefault()');
    expect(input).toContain('event.ctrlKey || event.metaKey');
    expect(input).toContain('{ passive: false }');
    expect(input).toContain('if (gestureBase) return');
    expect(input).toContain("'dblclick'");
    expect(input).toContain("'wheel'");
    expect(input).toContain('setPointerCapture');
    expect(input).toContain('releasePointerCapture');
    expect(input).toContain('lostpointercapture');
    expect(input).toContain('zoom.zoomBy');
    expect(input).toContain('zoom.panBy');
    expect(input).toContain('zoom.toggle');
    expect(input).toContain('zoom.zoomFrom(gestureBase');
    expect(input).toContain('update(next: ViewerZoomInput)');
    expect(input).toContain('cancelInteraction()');
  });

  test('la acción cancela arrastre y gesto al cambiar de foto y no aplica doble zoom', () => {
    const listeners = new Map<string, Set<(event: any) => void>>();
    let captured: number | null = null;
    const node = {
      clientWidth: 400,
      clientHeight: 300,
      addEventListener(type: string, listener: (event: any) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(listener);
      },
      removeEventListener(type: string, listener: (event: any) => void) {
        listeners.get(type)?.delete(listener);
      },
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 400, height: 300 }),
      setPointerCapture(id: number) { captured = id; },
      hasPointerCapture: (id: number) => captured === id,
      releasePointerCapture(id: number) { if (captured === id) captured = null; },
    };
    const fire = (type: string, event: Record<string, unknown>) => {
      const payload = {
        prevented: false,
        preventDefault() { this.prevented = true; },
        ...event,
      };
      for (const listener of listeners.get(type) ?? []) listener(payload);
      return payload;
    };

    const calls: string[] = [];
    let state: ZoomState = { scale: 2, x: 10, y: 20 };
    let dragging = false;
    const zoom: ZoomController = {
      get state() { return { ...state }; },
      get zoomed() { return state.scale > 1; },
      zoomBy(factor: number) { calls.push(`zoomBy:${factor}`); state = { ...state, scale: state.scale * factor }; },
      zoomFrom(base: ZoomState, scale: number) { calls.push(`zoomFrom:${scale}`); state = { ...base, scale }; },
      toggle() { calls.push('toggle'); },
      panBy(dx: number, dy: number) { calls.push(`panBy:${dx},${dy}`); },
      panFrom(start: ZoomState, dx: number) { calls.push(`panFrom:${dx}`); state = { ...start, x: start.x + dx }; },
      setDragging(value: boolean) { dragging = value; calls.push(`drag:${value}`); },
    };

    const capturedId = (): number | null => captured;
    const action = viewerZoomInput(node as unknown as HTMLElement, { zoom, source: 'foto-a' });

    fire('pointerdown', { button: 0, pointerId: 7, clientX: 300, clientY: 200 });
    expect(capturedId()).toBe(7);
    expect(dragging).toBe(true);
    fire('pointermove', { pointerId: 7, clientX: 340, clientY: 220 });
    expect(state.x).toBe(50);

    // Cambiar de foto en medio del arrastre lo cancela y suelta la captura.
    action.update({ zoom, source: 'foto-b' });
    expect(dragging).toBe(false);
    expect(capturedId()).toBeNull();
    const moves = calls.filter((call) => call.startsWith('panFrom:')).length;
    fire('pointermove', { pointerId: 7, clientX: 390, clientY: 250 });
    expect(calls.filter((call) => call.startsWith('panFrom:')).length).toBe(moves);

    // Pellizco WKWebView: la rueda con Ctrl durante el gesto no duplica el zoom.
    fire('gesturestart', { clientX: 300, clientY: 200 });
    fire('gesturechange', { scale: 1.5, clientX: 300, clientY: 200 });
    expect(calls.some((call) => call.startsWith('zoomFrom:'))).toBe(true);
    expect(state.scale).toBe(3);
    const beforeWheel = calls.filter((call) => call.startsWith('zoomBy:')).length;
    const duringGesture = fire('wheel', {
      ctrlKey: true, metaKey: false, deltaY: -100, deltaMode: 0, clientX: 300, clientY: 200,
    });
    expect(duringGesture.prevented).toBe(true);
    expect(calls.filter((call) => call.startsWith('zoomBy:')).length).toBe(beforeWheel);
    fire('gestureend', {});
    fire('wheel', {
      ctrlKey: true, metaKey: false, deltaY: -100, deltaMode: 0, clientX: 300, clientY: 200,
    });
    expect(calls.filter((call) => call.startsWith('zoomBy:')).length).toBe(beforeWheel + 1);

    action.destroy();
    expect(listeners.get('wheel')?.size ?? 0).toBe(0);
  });

  test('viewer-motion usa la foto de 1x dentro del escenario y cierra con zoom sin deformar', () => {
    const motion = read('src/scripts/viewer-motion.ts');
    expect(motion).toContain('reducedMotion()');
    expect(motion).toContain('stageBox(image, from)');
    expect(motion).toContain("closest<HTMLElement>('[data-viewer-stage]')");
    expect(motion).toContain('image.offsetWidth');
    expect(motion).toContain('image.offsetHeight');
    expect(motion).toContain('zoomVisual(image)');
    expect(motion).toContain('zoomCopyOf(image, visible, from, host, zoom)');
    expect(motion).toContain('flex:none;width:${photo.width}px;height:${photo.height}px');
    expect(motion).toContain('const insetX = Math.max(0, (visible.width - to.width / scale) / 2)');
    expect(motion).toContain('const insetY = Math.max(0, (visible.height - to.height / scale) / 2)');
    expect(motion).toContain("transform: 'translate(0px, 0px) scale(1)'");
    expect(motion).toContain('leaveViewer');
    expect(motion).toContain('viewerImage');
  });
});
