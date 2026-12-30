import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  interpolateZoom, ZOOM_TRANSITION_MS, type ZoomState,
} from '../../src/scripts/viewer-zoom';
import { viewerZoomInput, type ZoomController } from '../../src/scripts/viewer-zoom-input';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('A4 · visor: escenario fijo y transiciones', () => {
  test('la transición dura unos 200 ms y la interpolación conserva los extremos', () => {
    expect(ZOOM_TRANSITION_MS).toBe(200);
    const from: ZoomState = { scale: 1, x: 0, y: 0 };
    const to: ZoomState = { scale: 2.5, x: -150, y: 90 };
    expect(interpolateZoom(from, to, 0)).toEqual(from);
    expect(interpolateZoom(from, to, 1)).toEqual(to);
    const mid = interpolateZoom(from, to, 0.5);
    expect(mid.scale).toBeCloseTo(1.75);
    expect(mid.x).toBeCloseTo(-75);
    expect(mid.y).toBeCloseTo(45);
  });

  test('MediaViewer usa un escenario fijo del tamaño disponible y transiciones interrumpibles', () => {
    const viewer = read('src/components/whatsapp/conversation/MediaViewer.svelte');
    expect(viewer).not.toContain('zoomStageSize(fit, zoom.scale, maxSize)');
    expect(viewer).toContain('const stageSize = $derived(fit ? maxSize : null);');
    expect(viewer).toContain('style={frameStyle}');
    expect(viewer).toContain('style={stageStyle}');
    expect(viewer).toContain('zoom.zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP, null, true)');
    expect(viewer).toContain('onclick={() => zoom.reset(true)}');
    expect(viewer).toContain('zoom.reset(true)');
    expect(viewer).toContain('reducedMotion');
  });

  test('el estado cancela animaciones al interrumpir y respeta movimiento reducido', () => {
    const state = read('src/scripts/viewer-zoom-state.svelte.ts');
    expect(state).toContain('ZOOM_TRANSITION_MS');
    expect(state).toContain('cancelAnimation');
    expect(state).toContain('prefers-reduced-motion');
    expect(state).toContain('animateTo');
    expect(state).toContain('interpolateZoom');
  });
});

describe('Remate · visor de fotos sin placa y cierre en zona vacía', () => {
  test('las fotos flotan sin placa: diálogo transparente, barra de cristal debajo y × en la ventana', () => {
    const viewer = read('src/components/whatsapp/conversation/MediaViewer.svelte');
    // El vídeo conserva su tarjeta glass-menu; la foto no la usa.
    expect(viewer).toMatch(/isVideo \? 'glass-menu relative rounded-2xl px-gutter-md pb-gutter-md pt-7' : ''/);
    expect(viewer).toContain('viewer-bar glass-float');
    expect(viewer).toMatch(/isVideo \? 'absolute -right-3 -top-3' : 'absolute right-5 top-7'/);
    expect(viewer).toContain('viewer-close');
    expect(viewer).toContain('onclick={onBackdropClick}');
    expect(viewer).toContain('onclick={onStageClick}');
    expect(viewer).toContain('if (moved || zoom.zoomed) return;');
    expect(viewer).not.toContain('class="absolute inset-0 cursor-default bg-scrim/70 backdrop-blur-md"\n        onclick={closeViewer}');
  });

  test('la zona vacía solo cierra a 1x y sin arrastre; el vídeo mantiene su cierre', () => {
    const viewer = read('src/components/whatsapp/conversation/MediaViewer.svelte');
    expect(viewer).toContain('function onBackdropClick(): void');
    expect(viewer).toContain('if (isVideo) {');
    expect(viewer).toContain('if (moved || zoom.zoomed) return;');
    expect(viewer).toContain('onpointerdown={onOverlayPointerDown}');
    expect(viewer).toContain('onpointermove={onOverlayPointerMove}');
    expect(viewer).toContain('onpointerup={onOverlayPointerEnd}');
    expect(viewer).toMatch(/function onStageClick\(event: MouseEvent\)/);
    expect(viewer).toContain('event.target !== event.currentTarget');
  });
});

describe('A4 · entrada agrupada por fotograma y sin medir la página en cada evento', () => {
  function setupHarness() {
    let rectCalls = 0;
    const rect = { left: 100, top: 50, width: 960, height: 560 };
    const queue: Array<(now?: number) => void> = [];
    const raf = (cb: (now?: number) => void) => { queue.push(cb); return queue.length; };
    const caf = () => {};
    const listeners = new Map<string, Set<(event: any) => void>>();
    const node = {
      clientWidth: rect.width,
      clientHeight: rect.height,
      addEventListener(type: string, listener: (event: any) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(listener);
      },
      removeEventListener(type: string, listener: (event: any) => void) {
        listeners.get(type)?.delete(listener);
      },
      getBoundingClientRect: () => { rectCalls += 1; return rect; },
      setPointerCapture() {},
      hasPointerCapture: () => true,
      releasePointerCapture() {},
    };
    const fire = (type: string, event: Record<string, unknown> = {}) => {
      const payload = { prevented: false, preventDefault() { this.prevented = true; }, ...event };
      for (const listener of listeners.get(type) ?? []) listener(payload);
      return payload;
    };
    const flush = () => { while (queue.length) { const cb = queue.shift()!; cb(performance.now()); } };
    const calls: string[] = [];
    let state: ZoomState = { scale: 1, x: 0, y: 0 };
    let dragging = false;
    const zoom: ZoomController = {
      get state() { return { ...state }; },
      get zoomed() { return state.scale > 1; },
      zoomBy(factor: number, point: any, animate?: boolean) { calls.push(`zoomBy:${factor.toFixed(4)}:${point?.x ?? '-'}:${animate ?? false}`); state = { ...state, scale: Math.min(5, Math.max(1, state.scale * factor)) }; },
      zoomFrom(base: ZoomState, scale: number, point: any) { calls.push(`zoomFrom:${scale.toFixed(4)}:${point?.x ?? '-'}`); state = { ...base, scale }; },
      toggle() { calls.push('toggle'); },
      panBy(dx: number, dy: number) { calls.push(`panBy:${dx},${dy}`); state = { ...state, x: state.x + dx, y: state.y + dy }; },
      panFrom(start: ZoomState, dx: number, dy: number) { calls.push(`panFrom:${dx},${dy}`); state = { ...start, x: start.x + dx, y: start.y + dy }; },
      setDragging(value: boolean) { dragging = value; calls.push(`drag:${value}`); },
    };
    return {
      node, zoom, calls, fire, flush, get dragging() { return dragging; },
      get rectCalls() { return rectCalls; },
      get state() { return state; },
      set state(v: ZoomState) { state = v; },
      raf, caf,
    };
  }

  test('rueda con Ctrl se agrupa por fotograma y ancla el punto del cursor', () => {
    const saved = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
    const h = setupHarness();
    (globalThis as any).requestAnimationFrame = h.raf;
    (globalThis as any).cancelAnimationFrame = h.caf;
    try {
      const action = viewerZoomInput(h.node as unknown as HTMLElement, { zoom: h.zoom, source: 'foto' });
      const first = h.fire('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 300, clientY: 200 });
      const second = h.fire('wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 300, clientY: 200 });
      expect(first.prevented).toBe(true);
      expect(second.prevented).toBe(true);
      expect(h.calls.filter((c) => c.startsWith('zoomBy')).length).toBe(0);
      h.flush();
      const zooms = h.calls.filter((c) => c.startsWith('zoomBy'));
      expect(zooms.length).toBe(1);
      expect(zooms[0]).toContain('1.4918');
      expect(zooms[0]).toContain(':-280:false'); // (300,200) - centro (580,330)
      expect(h.rectCalls).toBe(1);
      action.destroy();
    } finally {
      (globalThis as any).requestAnimationFrame = saved.raf;
      (globalThis as any).cancelAnimationFrame = saved.caf;
    }
  });

  test('pellizco agrupa el último gesto por fotograma y lo aplica al soltar', () => {
    const saved = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
    const h = setupHarness();
    (globalThis as any).requestAnimationFrame = h.raf;
    (globalThis as any).cancelAnimationFrame = h.caf;
    try {
      const action = viewerZoomInput(h.node as unknown as HTMLElement, { zoom: h.zoom, source: 'foto' });
      h.fire('gesturestart', { clientX: 300, clientY: 200 });
      h.fire('gesturechange', { scale: 1.5, clientX: 300, clientY: 200 });
      h.fire('gesturechange', { scale: 2, clientX: 300, clientY: 200 });
      expect(h.calls.filter((c) => c.startsWith('zoomFrom')).length).toBe(0);
      // La rueda con Ctrl durante el pellizco no duplica el zoom.
      const wheelDuringGesture = h.fire('wheel', { ctrlKey: true, deltaY: -100, clientX: 300, clientY: 200 });
      expect(wheelDuringGesture.prevented).toBe(true);
      expect(h.calls.filter((c) => c.startsWith('zoomBy')).length).toBe(0);
      h.flush();
      const zooms = h.calls.filter((c) => c.startsWith('zoomFrom'));
      expect(zooms).toEqual(['zoomFrom:2.0000:-280']);
      h.fire('gestureend');
      expect(h.calls.filter((c) => c.startsWith('zoomFrom')).length).toBe(1);
      action.destroy();
    } finally {
      (globalThis as any).requestAnimationFrame = saved.raf;
      (globalThis as any).cancelAnimationFrame = saved.caf;
    }
  });

  test('arrastrar y desplazar con el trackpad se agrupan y no miden la página por evento', () => {
    const saved = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
    const h = setupHarness();
    (globalThis as any).requestAnimationFrame = h.raf;
    (globalThis as any).cancelAnimationFrame = h.caf;
    try {
      h.state = { scale: 2.5, x: 0, y: 0 };
      const action = viewerZoomInput(h.node as unknown as HTMLElement, { zoom: h.zoom, source: 'foto' });
      // Trackpad: dos deltas en el mismo fotograma se aplican juntos.
      h.fire('wheel', { deltaX: 10, deltaY: 20, deltaMode: 0, clientX: 300, clientY: 200 });
      h.fire('wheel', { deltaX: 5, deltaY: -5, deltaMode: 0, clientX: 300, clientY: 200 });
      expect(h.calls.filter((c) => c.startsWith('panBy')).length).toBe(0);
      h.flush();
      expect(h.calls.filter((c) => c.startsWith('panBy'))).toEqual(['panBy:-15,-15']);
      // Arrastre: varios movimientos por fotograma usan el estado inicial y el último puntero.
      h.fire('pointerdown', { button: 0, pointerId: 3, clientX: 300, clientY: 200 });
      h.fire('pointermove', { pointerId: 3, clientX: 320, clientY: 210 });
      h.fire('pointermove', { pointerId: 3, clientX: 340, clientY: 230 });
      expect(h.calls.filter((c) => c.startsWith('panFrom')).length).toBe(0);
      h.flush();
      expect(h.calls.filter((c) => c.startsWith('panFrom'))).toEqual(['panFrom:40,30']);
      h.fire('pointerup', { pointerId: 3 });
      expect(h.dragging).toBe(false);
      expect(h.rectCalls).toBe(0);
      action.destroy();
    } finally {
      (globalThis as any).requestAnimationFrame = saved.raf;
      (globalThis as any).cancelAnimationFrame = saved.caf;
    }
  });
});
