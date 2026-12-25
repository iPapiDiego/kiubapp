/**
 * Solo Linux: la rueda de ratón de WebKitGTK anima cada muesca en ~80 ms, que se ve como un
 * salto. Aquí se sustituye por un muelle crítico de ~200 ms. Touchpad, ruedas de alta
 * resolución, Ctrl+rueda, horizontal, arrastre y teclado siguen nativos.
 */
import { isLinux } from './linux-lite';

export const SMOOTH_SCROLL_KEY = 'linux-smooth-scroll';
/** Rigidez del muelle: una muesca queda a menos de 2 px del destino en 200 ms. */
const STIFFNESS = 30;
/** Por debajo no es una muesca entera (rueda de alta resolución). */
const MIN_NOTCH_PX = 40;

declare global {
  interface Window {
    /** Lo escribe el lado nativo: el último desplazamiento vino de una muesca de ratón. */
    __KIUB_WHEEL_NOTCH__?: boolean;
  }
}

export interface Spring { pos: number; velocity: number; target: number }

/** Avanza el muelle `dt` segundos. Solución exacta: no depende de los fotogramas. */
export function stepSpring({ pos, velocity, target }: Spring, dt: number): Spring {
  const offset = pos - target;
  const slope = velocity + STIFFNESS * offset;
  const decay = Math.exp(-STIFFNESS * dt);
  return {
    pos: target + (offset + slope * dt) * decay,
    velocity: (velocity - STIFFNESS * slope * dt) * decay,
    target,
  };
}

const settled = (s: Spring): boolean => Math.abs(s.pos - s.target) < 0.5 && Math.abs(s.velocity) < 20;

interface Motion { spring: Spring; written: number; frame: number; last: number }
const motions = new WeakMap<HTMLElement, Motion>();

export function cancelSmoothWheel(node: HTMLElement | null): void {
  const motion = node && motions.get(node);
  if (!node || !motion) return;
  cancelAnimationFrame(motion.frame);
  motions.delete(node);
}

/** Destino del movimiento en curso, o `undefined` si no hay ninguno. */
export function smoothWheelTarget(node: HTMLElement): number | undefined {
  return motions.get(node)?.spring.target;
}

/** La lista recolocó su contenido (ancla): el movimiento sigue desde el sitio nuevo. */
export function shiftSmoothWheel(node: HTMLElement, delta: number): void {
  const motion = motions.get(node);
  if (!motion) return;
  motion.spring.pos += delta;
  motion.spring.target += delta;
  motion.written += delta;
}

function enabled(): boolean {
  if (window.__KIUB_WHEEL_NOTCH__ !== true) return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    return window.localStorage.getItem(SMOOTH_SCROLL_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Un desplazable interior que aún puede moverse se queda con la rueda. */
function innerScrolls(from: EventTarget | null, node: HTMLElement, down: boolean): boolean {
  for (let el = from as HTMLElement | null; el && el !== node; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight) continue;
    if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    if (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
  }
  return false;
}

function frame(node: HTMLElement, motion: Motion, now: number): void {
  // Otro movió el desplazamiento (seguir abajo, salto, barra): se le deja.
  if (Math.abs(node.scrollTop - motion.written) > 1) return cancelSmoothWheel(node);
  const dt = Math.min(Math.max(now - motion.last, 0), 50) / 1000;
  motion.last = now;
  const max = node.scrollHeight - node.clientHeight;
  motion.spring = stepSpring(motion.spring, dt);
  // Si el contenido se acortó, el destino quedaría fuera y el bucle no pararía nunca.
  motion.spring.target = Math.min(Math.max(motion.spring.target, 0), max);
  motion.spring.pos = Math.min(Math.max(motion.spring.pos, 0), max);
  const done = settled(motion.spring);
  node.scrollTop = done ? motion.spring.target : motion.spring.pos;
  motion.written = node.scrollTop;
  if (done) motions.delete(node);
  else motion.frame = requestAnimationFrame((next) => frame(node, motion, next));
}

function onWheel(node: HTMLElement, event: WheelEvent): void {
  const delta = event.deltaY;
  const plain = !event.defaultPrevented && event.deltaMode === 0 && event.deltaX === 0
    && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && !event.buttons;
  if (!plain || Math.abs(delta) < MIN_NOTCH_PX || !enabled()) return cancelSmoothWheel(node);
  if (innerScrolls(event.target, node, delta > 0)) return;
  const max = node.scrollHeight - node.clientHeight;
  const current = motions.get(node);
  const sameWay = current && Math.sign(current.spring.target - current.spring.pos) === Math.sign(delta);
  const from = sameWay ? current.spring.target : (current?.spring.pos ?? node.scrollTop);
  const target = Math.min(Math.max(from + delta, 0), max);
  // En el tope no se toca: que el gesto siga hacia fuera como siempre.
  if (!current && Math.abs(target - node.scrollTop) < 1) return;
  event.preventDefault();
  if (sameWay) {
    current.spring.target = target;
    return;
  }
  cancelSmoothWheel(node);
  const motion: Motion = {
    spring: { pos: node.scrollTop, velocity: 0, target },
    written: node.scrollTop,
    frame: 0,
    last: performance.now() - 16,
  };
  motions.set(node, motion);
  // El primer paso va dentro del propio evento: esperar al fotograma siguiente añade retraso.
  frame(node, motion, performance.now());
}

/** Acción Svelte y función para el HTML de Astro. Fuera de Linux no hace nada. */
export function smoothWheel(node: HTMLElement): { destroy(): void } {
  if (!isLinux()) return { destroy() {} };
  const wheel = (event: WheelEvent): void => onWheel(node, event);
  const stop = (): void => cancelSmoothWheel(node);
  node.addEventListener('wheel', wheel, { passive: false });
  node.addEventListener('pointerdown', stop);
  window.addEventListener('keydown', stop, true);
  return {
    destroy() {
      stop();
      node.removeEventListener('wheel', wheel);
      node.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop, true);
    },
  };
}
