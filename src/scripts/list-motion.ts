/**
 * Movimiento de navegación y listas (zona A): solo transform y opacity, con WAAPI para
 * poder interrumpir sin dejar restos. Las reglas de qué se mueve son funciones puras.
 */

import type { Chat } from '../types/wa';
import { lastActivity } from './call-log';
import { isLinux } from './linux-lite';

const RISE_MS = 240;
const GLIDE_MS = 220;
const BOUNCE_MS = 260;
const ENTER_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const SPRING_EASING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

/** Más chats con novedad a la vez que esto es una sincronización: no se anima. */
export const BURST_CHATS = 3;
/** Dos cambios de orden más seguidos que esto son una ráfaga: no se anima. */
export const BURST_GAP_MS = 300;

export interface ListSnapshot {
  ids: readonly string[];
  /** Marca de tiempo de lo último que pasó en cada chat (mensaje o llamada). */
  stamps: ReadonlyMap<string, number>;
  /** Ventana virtual pintada: [start, end). */
  start: number;
  end: number;
  /** Cambia con el filtro, la búsqueda o el tamaño del texto. */
  context: string;
}

export interface RowMove {
  jid: string;
  /** Filas desde las que sale: positivo sube, negativo baja. */
  rows: number;
  /** La fila no estaba pintada: entra con fundido. */
  enter: boolean;
}

/** Decide qué filas pintadas se mueven al reordenarse la lista virtualizada. */
export function planRowMoves(
  prev: ListSnapshot | null,
  next: ListSnapshot,
  sinceLastChangeMs: number,
): RowMove[] {
  if (!prev || prev.ids.length === 0 || prev.context !== next.context) return [];
  if (sinceLastChangeMs < BURST_GAP_MS) return [];
  let changed = 0;
  for (const [jid, stamp] of next.stamps) {
    if (prev.stamps.get(jid) !== stamp) changed += 1;
  }
  if (changed > BURST_CHATS) return [];
  const before = new Map(prev.ids.map((jid, index) => [jid, index]));
  const moves: RowMove[] = [];
  for (let index = next.start; index < Math.min(next.end, next.ids.length); index += 1) {
    const jid = next.ids[index];
    const old = before.get(jid);
    if (old === undefined || old === index) continue;
    const mounted = old >= prev.start && old < prev.end;
    // Una fila reciclada solo se anima si sube (le llegó un mensaje).
    if (!mounted && old < index) continue;
    // Recorrido de una fila como máximo: más largo cruza texto sobre texto.
    moves.push({ jid, rows: Math.sign(old - index), enter: !mounted });
  }
  return moves;
}

export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const running = new WeakMap<Element, Animation>();

/** Reproduce una animación cancelando la anterior del mismo elemento. */
function play(el: Element, frames: Keyframe[], duration: number, easing: string): Animation | null {
  if (reducedMotion() || typeof el.animate !== 'function') return null;
  running.get(el)?.cancel();
  const animation = el.animate(frames, { duration, easing });
  running.set(el, animation);
  return animation;
}

export interface RowMotionParams {
  chats: readonly Pick<Chat, 'jid' | 'last' | 'call'>[];
  start: number;
  end: number;
  rowHeight: number;
  context: string;
  /** Sincronización en curso: no se anima. */
  paused?: boolean;
}

export function snapshot(params: RowMotionParams): ListSnapshot {
  return {
    ids: params.chats.map((chat) => chat.jid),
    stamps: new Map(params.chats.map((chat) => [chat.jid, lastActivity(chat)?.timestamp ?? 0])),
    start: params.start,
    end: params.end,
    context: `${params.context}|${params.rowHeight}`,
  };
}

/** Acción de Svelte: FLIP de las filas (`[data-jid]`) al cambiar el orden. */
export function rowMotion(node: HTMLElement, params: RowMotionParams) {
  let chats = params.chats;
  let prev = snapshot(params);
  let changedAt = 0;
  return {
    update(next: RowMotionParams) {
      // Al desplazar solo cambia la ventana: no hay que recorrer la lista.
      if (next.chats === chats) {
        prev = { ...prev, start: next.start, end: next.end, context: `${next.context}|${next.rowHeight}` };
        return;
      }
      chats = next.chats;
      const current = snapshot(next);
      const reordered = current.ids.length !== prev.ids.length
        || current.ids.some((jid, index) => prev.ids[index] !== jid);
      const now = performance.now();
      const moves = reordered && !next.paused ? planRowMoves(prev, current, now - changedAt) : [];
      prev = current;
      if (!reordered) return;
      changedAt = now;
      if (moves.length === 0) return;
      const byJid = new Map(moves.map((move) => [move.jid, move]));
      for (const row of node.querySelectorAll<HTMLElement>(':scope > [data-jid]')) {
        const move = byJid.get(row.dataset.jid ?? '');
        if (!move) continue;
        play(row, [
          { transform: `translateY(${move.rows * next.rowHeight}px)`, opacity: move.enter ? 0 : 1 },
          { transform: 'none', opacity: 1 },
        ], RISE_MS, ENTER_EASING);
      }
    },
  };
}

/** Pequeño rebote de una insignia. */
export function bounce(el: Element): void {
  play(el, [{ transform: 'scale(0.7)' }, { transform: 'none' }], BOUNCE_MS, SPRING_EASING);
}

/** Rebota la insignia solo cuando su número sube después del montaje. */
export function bounceOnIncrease(node: HTMLElement, count: number) {
  let previous = count;
  // La insignia se monta al pasar de 0 a no leído: eso también es un cambio.
  return {
    update(next: number) {
      if (next > previous) bounce(node);
      previous = next;
    },
  };
}

const ghosts = new WeakMap<HTMLElement, () => void>();

/**
 * Desliza el fondo del elemento activo desde el anterior: un doble provisional viaja
 * por detrás y al terminar queda el estilo real del tema, sin restos.
 */
export function glide(host: HTMLElement, from: HTMLElement, to: HTMLElement): void {
  ghosts.get(host)?.();
  // En Linux la pastilla salta sin deslizarse: evita medir y animar en cada cambio.
  if (isLinux() || reducedMotion() || from === to || typeof to.animate !== 'function') return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (a.width === 0 || b.width === 0) return;
  host.classList.add('motion-glide-host');
  // Sin transiciones, el estilo calculado ya es el final del estado activo.
  to.classList.add('motion-still');
  const style = getComputedStyle(to);
  const ghost = document.createElement('span');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.className = 'motion-ghost';
  Object.assign(ghost.style, {
    width: `${to.offsetWidth}px`,
    height: `${to.offsetHeight}px`,
    background: style.background,
    border: style.border,
    borderRadius: style.borderRadius,
    boxShadow: style.boxShadow,
  });
  to.classList.add('motion-arriving');
  host.appendChild(ghost);
  ghost.style.left = `${to.offsetLeft}px`;
  ghost.style.top = `${to.offsetTop}px`;
  const animation = ghost.animate([
    { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})` },
    { transform: 'none' },
  ], { duration: GLIDE_MS, easing: ENTER_EASING });
  const clean = (): void => {
    ghosts.delete(host);
    animation.cancel();
    ghost.remove();
    to.classList.remove('motion-arriving', 'motion-still');
  };
  ghosts.set(host, clean);
  animation.onfinish = clean;
}

/** Acción de Svelte para pastillas: desliza el fondo hasta la que tiene `aria-pressed`. */
export function pillGlide(host: HTMLElement, _active: string) {
  const pressed = (): HTMLElement | null => host.querySelector('[aria-pressed="true"]');
  let previous = pressed();
  return {
    update(_next: string) {
      const current = pressed();
      if (previous && current) glide(host, previous, current);
      previous = current;
    },
    destroy: () => ghosts.get(host)?.(),
  };
}

/** Sección que se anima al navegar, o null si no hubo un cambio hecho por la persona. */
export function sectionEnter(previous: string | null, next: string | null): string | null {
  return previous && next && previous !== next ? next : null;
}
