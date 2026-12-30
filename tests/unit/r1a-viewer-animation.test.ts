import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import type { ZoomFrame, ZoomPoint, ZoomState } from '../../src/scripts/viewer-zoom';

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
  return { zoom, get runs() { return runs; }, stop() { stop(); } };
}`;

interface ZoomApi {
  readonly scale: number; readonly state: ZoomState;
  setFrame(frame: ZoomFrame): void; zoomBy(factor: number, point: ZoomPoint | null, animate?: boolean): void;
  panBy(dx: number, dy: number): void; panFrom(start: ZoomState, dx: number, dy: number): void;
  reset(animate?: boolean): void; toggle(point: ZoomPoint | null): void; cancelAnimation(): void;
}
interface ZoomHarness { readonly zoom: ZoomApi; stop(): void; }
interface ZoomRuntime {
  state: { createViewerZoom(options?: { reducedMotion?: () => boolean }): ZoomApi };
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

const VERTICAL: ZoomFrame = { fit: { width: 252, height: 560 }, max: { width: 960, height: 560 } };

describe('zoom del visor: transición corta interrumpible y movimiento reducido', () => {
  test('botones, doble clic y restablecer animan 200 ms y se pueden interrumpir a mitad', async () => {
    const runtime = await loadZoomRuntime();
    const priorRaf = globalThis.requestAnimationFrame;
    const priorCaf = globalThis.cancelAnimationFrame;
    const priorPerf = Object.getOwnPropertyDescriptor(globalThis, 'performance');
    let now = 0;
    let nextId = 1;
    const frames = new Map<number, (time: number) => void>();
    (globalThis as any).requestAnimationFrame = (cb: (time: number) => void) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    };
    (globalThis as any).cancelAnimationFrame = (id: number) => { frames.delete(id); };
    Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
    const tick = (time: number): void => {
      now = time;
      const pending = [...frames.values()];
      frames.clear();
      for (const cb of pending) cb(time);
      runtime.harness.flushSync();
    };
    try {
      const harness = runtime.harness.createHarness(
        () => runtime.state.createViewerZoom({ reducedMotion: () => false }), VERTICAL,
      );
      runtime.harness.flushSync();
      const zoom = harness.zoom;
      expect(zoom.scale).toBe(1);

      // Un botón: de 1x a 2x con ease-out cúbico en 200 ms.
      zoom.zoomBy(2, null, true);
      expect(zoom.scale).toBe(1);
      expect(frames.size).toBe(1);
      tick(100);
      expect(zoom.scale).toBeCloseTo(1.875, 5);
      tick(200);
      expect(zoom.scale).toBe(2);
      expect(frames.size).toBe(0);

      // Interrumpir a mitad con un gesto (zoom inmediato): parte del valor visible.
      zoom.zoomBy(1.5, null, true);
      tick(300);
      const mid = zoom.scale;
      expect(mid).toBeGreaterThan(2);
      expect(mid).toBeLessThan(3);
      zoom.zoomBy(1.2, null);
      expect(zoom.scale).toBeCloseTo(mid * 1.2, 5);
      expect(frames.size).toBe(0);

      // Interrumpir con otro botón: la nueva animación también parte del valor visible.
      const from = zoom.scale;
      zoom.zoomBy(1.25, null, true);
      tick(400);
      const target = Math.min(5, from * 1.25);
      expect(zoom.scale).toBeCloseTo(from + (target - from) * 0.875, 5);
      // Restablecer con animación y luego rematarlo de inmediato.
      zoom.reset(true);
      expect(frames.size).toBe(1);
      tick(500);
      expect(zoom.scale).toBeGreaterThan(1);
      expect(zoom.scale).toBeLessThan(target);
      tick(600);
      expect(zoom.scale).toBe(1);
      expect(frames.size).toBe(0);
      // Restablecer sin animación (cambio de foto) es inmediato.
      zoom.zoomBy(2, null);
      zoom.reset();
      expect(zoom.scale).toBe(1);
      expect(frames.size).toBe(0);
      // Doble clic: también anima.
      zoom.toggle(null);
      expect(zoom.scale).toBe(1);
      expect(frames.size).toBe(1);
      tick(700);
      expect(zoom.scale).toBeCloseTo(2.3125, 5);
      tick(800);
      expect(zoom.scale).toBeCloseTo(2.5, 5);
      harness.stop();

      // Con prefers-reduced-motion no hay transición ni fotogramas pendientes.
      const reduced = runtime.harness.createHarness(
        () => runtime.state.createViewerZoom({ reducedMotion: () => true }), VERTICAL,
      );
      runtime.harness.flushSync();
      reduced.zoom.zoomBy(2, null, true);
      expect(reduced.zoom.scale).toBe(2);
      expect(frames.size).toBe(0);
      reduced.zoom.toggle(null);
      expect(reduced.zoom.scale).toBe(1);
      reduced.zoom.zoomBy(2, null, true);
      reduced.zoom.reset(true);
      expect(reduced.zoom.scale).toBe(1);
      reduced.stop();
    } finally {
      if (priorRaf === undefined) delete (globalThis as any).requestAnimationFrame;
      else (globalThis as any).requestAnimationFrame = priorRaf;
      if (priorCaf === undefined) delete (globalThis as any).cancelAnimationFrame;
      else (globalThis as any).cancelAnimationFrame = priorCaf;
      if (priorPerf) Object.defineProperty(globalThis, 'performance', priorPerf);
    }
  });
});

