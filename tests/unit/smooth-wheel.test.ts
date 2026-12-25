import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  cancelSmoothWheel, shiftSmoothWheel, smoothWheel, smoothWheelTarget, stepSpring, SMOOTH_SCROLL_KEY,
} from '../../src/scripts/smooth-wheel';

const saved = new Map<string, unknown>();
const names = ['window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
let frames: ((now: number) => void)[] = [];
let now = 0;
let reduced = false;
const store = new Map<string, string>();
const windowListeners = new Map<string, () => void>();

beforeEach(() => {
  const g = globalThis as Record<string, unknown>;
  for (const name of names) saved.set(name, g[name]);
  frames = []; reduced = false; store.clear(); windowListeners.clear(); now = performance.now();
  g.document = { documentElement: { classList: { contains: (c: string) => c === 'platform-linux' } } };
  g.window = {
    __KIUB_WHEEL_NOTCH__: true,
    matchMedia: () => ({ matches: reduced }),
    localStorage: { getItem: (k: string) => store.get(k) ?? null },
    addEventListener: (type: string, fn: () => void) => windowListeners.set(type, fn),
    removeEventListener: (type: string) => windowListeners.delete(type),
  };
  g.requestAnimationFrame = (fn: (t: number) => void) => frames.push(fn);
  g.cancelAnimationFrame = () => { frames = []; };
  g.getComputedStyle = () => ({ overflowY: 'auto' });
});
afterEach(() => {
  const g = globalThis as Record<string, unknown>;
  for (const [name, value] of saved) g[name] = value;
});

function list(scrollTop = 0) {
  const listeners = new Map<string, (event: unknown) => void>();
  const node = {
    scrollTop, scrollHeight: 2000, clientHeight: 500,
    addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const element = node as unknown as HTMLElement;
  const action = smoothWheel(element);
  function wheel(deltaY: number, extra: Record<string, unknown> = {}): boolean {
    let prevented = false;
    listeners.get('wheel')?.({
      deltaY, deltaX: 0, deltaMode: 0, buttons: 0, target: element, defaultPrevented: false,
      preventDefault: () => { prevented = true; }, ...extra,
    });
    return prevented;
  }
  return { node, element, action, wheel, listeners };
}
/** Ejecuta fotogramas de `ms` hasta que se pare o pasen `count`. */
function run(ms = 16, count = 100): number {
  let done = 0;
  while (frames.length && done < count) {
    const [next] = frames.splice(0, 1);
    now += ms; done += 1; next!(now);
  }
  return done;
}

describe('muelle', () => {
  test('una muesca llega en ~200 ms sin pasarse, con los fotogramas que sean', () => {
    const at = (hz: number) => {
      let spring = { pos: 0, velocity: 0, target: 96 };
      for (let i = 0; i < hz / 5; i += 1) {
        spring = stepSpring(spring, 1 / hz);
        expect(spring.pos).toBeLessThanOrEqual(96);
      }
      return spring.pos;
    };
    expect(at(60)).toBeGreaterThan(94);
    expect(at(60)).toBeCloseTo(at(240), 6);
    expect(stepSpring({ pos: 0, velocity: 0, target: 96 }, 1 / 60).pos).toBeGreaterThan(5);
  });
});

describe('rueda suave', () => {
  test('anima la muesca, el primer fotograma ya se mueve y el bucle se para', () => {
    const { node, element, wheel } = list();
    expect(wheel(96)).toBe(true);
    // Sin esperar a ningún fotograma.
    expect(node.scrollTop).toBeGreaterThan(5);
    expect(node.scrollTop).toBeLessThan(96);
    expect(run()).toBeLessThan(25);
    expect(node.scrollTop).toBe(96);
    expect(smoothWheelTarget(element)).toBeUndefined();
  });

  test('las muescas seguidas se acumulan, invertir manda desde donde va y respeta los topes', () => {
    const { node, element, wheel } = list();
    wheel(96); run(16, 3); wheel(96);
    expect(smoothWheelTarget(element)).toBe(192);
    run(16, 3); const here = node.scrollTop; wheel(-96);
    expect(smoothWheelTarget(element)).toBeCloseTo(Math.max(0, here - 96), 6);
    run();
    for (let i = 0; i < 30; i += 1) wheel(96);
    expect(smoothWheelTarget(element)).toBe(1500);
    run();
    expect(node.scrollTop).toBe(1500);
    expect(wheel(96)).toBe(false);
  });

  test('nativo: touchpad, alta resolución, modificadores, arrastre, reducir movimiento y apagado', () => {
    const { wheel } = list(500);
    expect(wheel(12)).toBe(false);
    for (const extra of [{ ctrlKey: true }, { shiftKey: true }, { deltaX: 5 }, { buttons: 1 }, { deltaMode: 1 }]) {
      expect(wheel(96, extra)).toBe(false);
    }
    (globalThis.window as Window).__KIUB_WHEEL_NOTCH__ = false;
    expect(wheel(96)).toBe(false);
    (globalThis.window as Window).__KIUB_WHEEL_NOTCH__ = true;
    reduced = true;
    expect(wheel(96)).toBe(false);
    reduced = false;
    store.set(SMOOTH_SCROLL_KEY, 'off');
    expect(wheel(96)).toBe(false);
    store.set(SMOOTH_SCROLL_KEY, 'on');
    expect(wheel(96)).toBe(true);
  });

  test('un desplazable interior que puede moverse se queda la rueda', () => {
    const { element, wheel } = list();
    const inner = { scrollHeight: 300, clientHeight: 100, scrollTop: 0, parentElement: element };
    expect(wheel(96, { target: inner })).toBe(false);
    inner.scrollTop = 200;
    expect(wheel(96, { target: inner })).toBe(true);
  });

  test('cede ante un desplazamiento ajeno, clic, tecla, cancelación y destrucción', () => {
    const { node, element, wheel, listeners, action } = list();
    wheel(96); run(16, 2); node.scrollTop = 900; run();
    expect(node.scrollTop).toBe(900);
    expect(smoothWheelTarget(element)).toBeUndefined();
    for (const stop of [
      () => listeners.get('pointerdown')!(null),
      () => windowListeners.get('keydown')!(),
      () => cancelSmoothWheel(element),
      () => action.destroy(),
    ]) {
      wheel(96); run(16, 2); stop();
      const at = node.scrollTop;
      run();
      expect(node.scrollTop).toBe(at);
    }
    expect(listeners.size).toBe(0);
    expect(windowListeners.size).toBe(0);
  });

  test('al recolocar el ancla el movimiento sigue desde el sitio nuevo', () => {
    const { node, element, wheel } = list(400);
    wheel(-96); run(16, 2);
    shiftSmoothWheel(element, 250); node.scrollTop += 250;
    run();
    expect(node.scrollTop).toBe(400 - 96 + 250);
  });

  test('si el contenido se acorta por debajo del destino, llega al tope nuevo y el bucle se para', () => {
    const { node, element, wheel } = list(1000);
    wheel(400); run(16, 2);
    node.scrollHeight = 1700;
    expect(run()).toBeLessThan(40);
    expect(node.scrollTop).toBe(1200);
    expect(smoothWheelTarget(element)).toBeUndefined();
  });
});
