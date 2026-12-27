/**
 * Movimiento del visor: la foto crece desde su miniatura y vuelve a ella.
 * Vuela una copia (`transform` y `clip-path`) colgada junto al visor, así el
 * visor real abre y cierra al momento y nada espera a la animación.
 */
import { reducedMotion } from './message-motion';

const OPEN_MS = 240;
const CLOSE_MS = 180;
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
/** Una pulsación más antigua ya no se relaciona con la foto que se abre. */
const PRESS_TTL_MS = 20_000;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

/**
 * Estado de la copia cuando está sobre la miniatura: escala uniforme que cubre
 * el hueco y recorte que deja la misma proporción y esquinas.
 */
export function flightFrame(origin: Box, target: Box): { transform: string; clipPath: string } {
  const scale = Math.max(origin.width / target.width, origin.height / target.height);
  const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
  const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
  const x = Math.max(0, (target.width - origin.width / scale) / 2);
  const y = Math.max(0, (target.height - origin.height / scale) / 2);
  return {
    transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
    clipPath: `inset(${y}px ${x}px round ${origin.radius / scale}px)`,
  };
}

/** Rectángulo que ocupa de verdad la foto dentro de su caja con `object-contain`. */
export function containBox(box: Box, width: number, height: number): Box {
  if (!(width > 0) || !(height > 0)) return box;
  const scale = Math.min(box.width / width, box.height / height);
  const w = width * scale;
  const h = height * scale;
  return { ...box, width: w, height: h, left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2 };
}

interface Flight {
  cancel(): void;
  /** Da la vuelta desde donde va; solo existe mientras la foto está creciendo. */
  reverse?(): void;
}

const flights = new Set<Flight>();
let press: { image: HTMLImageElement; at: number } | null = null;
let current: { image: HTMLImageElement; origin: HTMLImageElement | null } | null = null;
let tracking = false;

export function cancelViewerMotion(): void {
  [...flights].forEach((flight) => flight.cancel());
}

/** Recuerda la miniatura pulsada: WebKit no enfoca los botones al hacer clic. */
export function trackViewerOrigin(): void {
  if (tracking || typeof document === 'undefined') return;
  tracking = true;
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('.viewer-overlay')) return;
    const image = target.closest('button')?.querySelector('img') ?? null;
    press = image ? { image, at: Date.now() } : null;
  }, true);
  // Las copias llevan la foto: al bloquear desaparecen en el acto.
  window.addEventListener('shell-lock-changed', () => { press = null; cancelViewerMotion(); });
}

function radiusOf(element: Element, width: number, height: number): number {
  const value = getComputedStyle(element).borderTopLeftRadius;
  const raw = parseFloat(value) || 0;
  const px = value.endsWith('%') ? (raw / 100) * Math.min(width, height) : raw;
  return Math.min(px, width / 2, height / 2);
}

/** Caja visible de la miniatura, o `null` si ya no está a la vista (se usa fundido). */
function originBox(image: HTMLImageElement): Box | null {
  if (!image.isConnected || image.getClientRects().length === 0) return null;
  const rect = image.getBoundingClientRect();
  let left = Math.max(0, rect.left);
  let top = Math.max(0, rect.top);
  let right = Math.min(window.innerWidth, rect.right);
  let bottom = Math.min(window.innerHeight, rect.bottom);
  let radius = radiusOf(image, rect.width, rect.height);
  for (let node = image.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const clip = node.getBoundingClientRect();
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
    // El marco redondeado de la miniatura es quien recorta las esquinas.
    if (clip.width <= rect.width + 4) radius = Math.max(radius, radiusOf(node, rect.width, rect.height));
  }
  const visible = Math.max(0, right - left) * Math.max(0, bottom - top);
  if (!(rect.width > 0) || visible < rect.width * rect.height * 0.6) return null;
  const box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height, radius };
  return getComputedStyle(image).objectFit === 'contain'
    ? containBox(box, image.naturalWidth, image.naturalHeight)
    : box;
}

/**
 * Caja sin transformar de la foto ajustada. Dentro del escenario de zoom la
 * foto conserva su tamaño de 1x centrada, aunque el escenario haya crecido.
 */
function layoutBox(image: HTMLImageElement): Box | null {
  const stage = image.closest<HTMLElement>('[data-viewer-stage]');
  if (stage) {
    const rect = stage.getBoundingClientRect();
    const width = image.offsetWidth;
    const height = image.offsetHeight;
    if (!(rect.width > 0) || !(rect.height > 0) || !(width > 0) || !(height > 0)) return null;
    return {
      left: rect.left + (rect.width - width) / 2,
      top: rect.top + (rect.height - height) / 2,
      width,
      height,
      radius: radiusOf(stage, width, height),
    };
  }
  const rect = image.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  return {
    left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    radius: radiusOf(image, rect.width, rect.height),
  };
}

/** Caja visible del escenario de zoom (la que recorta la foto ampliada). */
function stageBox(image: HTMLImageElement, fallback: Box): Box {
  const stage = image.closest<HTMLElement>('[data-viewer-stage]');
  const rect = stage?.getBoundingClientRect();
  if (!stage || !rect || !(rect.width > 0) || !(rect.height > 0)) return fallback;
  return {
    left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    radius: radiusOf(stage, rect.width, rect.height),
  };
}

function targetBox(image: HTMLImageElement): Box | null {
  const box = layoutBox(image);
  if (!box) return null;
  return containBox(box, image.naturalWidth, image.naturalHeight);
}

interface ZoomVisual {
  scale: number;
  x: number;
  y: number;
}

/** Zoom que el visor pinta en la foto; `null` si está a 1x sin desplazar. */
function zoomVisual(image: HTMLImageElement): ZoomVisual | null {
  const scale = Number(image.dataset.zoomScale ?? '1');
  const x = Number(image.dataset.zoomX ?? '0');
  const y = Number(image.dataset.zoomY ?? '0');
  if (!Number.isFinite(scale) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Math.abs(scale - 1) < 0.001 && Math.abs(x) < 0.01 && Math.abs(y) < 0.01) return null;
  return { scale, x, y };
}

function copyOf(image: HTMLImageElement, box: Box, host: Element): HTMLImageElement {
  const copy = document.createElement('img');
  copy.src = image.currentSrc || image.src;
  copy.alt = '';
  copy.setAttribute('data-private', '');
  copy.setAttribute('aria-hidden', 'true');
  copy.dataset.viewerGhost = 'true';
  copy.style.cssText = `position:fixed;z-index:60;pointer-events:none;margin:0;max-width:none;object-fit:fill;`
    + `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
  host.appendChild(copy);
  return copy;
}

/**
 * Copia con zoom: el envoltorio mide lo que el escenario visible y dentro va la
 * foto a su tamaño de 1x, centrada y ampliada igual que en pantalla. Así el
 * cierre parte de lo visible y termina en la foto completa, sin deformarla.
 */
function zoomCopyOf(
  image: HTMLImageElement, visible: Box, photo: Box, host: Element, zoom: ZoomVisual,
): { wrap: HTMLDivElement; inner: HTMLImageElement } {
  const wrap = document.createElement('div');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.dataset.viewerGhost = 'true';
  wrap.style.cssText = `position:fixed;z-index:60;pointer-events:none;margin:0;overflow:hidden;`
    + `display:flex;align-items:center;justify-content:center;`
    + `left:${visible.left}px;top:${visible.top}px;width:${visible.width}px;height:${visible.height}px`;
  const inner = document.createElement('img');
  inner.src = image.currentSrc || image.src;
  inner.alt = '';
  inner.setAttribute('data-private', '');
  inner.setAttribute('aria-hidden', 'true');
  inner.style.cssText = `display:block;flex:none;width:${photo.width}px;height:${photo.height}px;`
    + `max-width:none;object-fit:fill;transform-origin:center center;`
    + `transform:translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
  wrap.appendChild(inner);
  host.appendChild(wrap);
  return { wrap, inner };
}

/** Anima un elemento temporal y ejecuta `end` una sola vez, acabe o se interrumpa. */
function run(
  node: HTMLElement, frames: Keyframe[], ms: number, end: () => void,
): Flight & { animation: Animation } {
  const animation = node.animate(frames, { duration: ms, easing: EASE, fill: 'both' });
  let ended = false;
  const flight = {
    animation,
    cancel(): void {
      if (ended) return;
      ended = true;
      flights.delete(flight);
      animation.cancel();
      end();
    },
  };
  flights.add(flight);
  animation.onfinish = () => flight.cancel();
  return flight;
}

/** Acción del envoltorio del visor: el fondo y el diálogo aparecen con fundido. */
export function viewerOverlay(node: HTMLElement): void {
  if (reducedMotion() || !node.animate) return;
  for (const child of node.children) {
    child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out', fill: 'backwards' });
  }
}

/** Acción de la foto del visor: crece desde la miniatura, o funde si no la hay. */
export function viewerImage(node: HTMLImageElement, url: string) {
  cancelViewerMotion();
  const origin = press && Date.now() - press.at < PRESS_TTL_MS ? press.image : null;
  press = null;
  current = { image: node, origin };
  let frame = 0;
  let shownUrl = url;
  const fade = (): void => {
    if (!reducedMotion()) node.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  };
  const grow = (): void => {
    const from = origin ? originBox(origin) : null;
    const to = targetBox(node);
    const host = node.closest('.viewer-overlay')?.parentElement;
    node.style.opacity = '';
    if (!origin || !from || !to || !host) return fade();
    const copy = copyOf(node, to, host);
    node.style.opacity = '0';
    origin.style.opacity = '0';
    const flight = run(copy, [flightFrame(from, to), { transform: 'none', clipPath: `inset(0px 0px round ${to.radius}px)` }],
      OPEN_MS, () => { copy.remove(); node.style.opacity = ''; origin.style.opacity = ''; });
    (flight as Flight).reverse = () => {
      flight.animation.onfinish = () => flight.cancel();
      flight.animation.reverse();
    };
  };
  const onLoad = (): void => {
    // Sin miniatura se funde ya, antes de que la foto llegue a pintarse.
    if (!origin) return fade();
    cancelAnimationFrame(frame);
    // Un cuadro después: el visor ya habrá fijado el tamaño final.
    frame = requestAnimationFrame(grow);
  };
  if (!reducedMotion()) {
    if (origin) node.style.opacity = '0';
    if (node.complete && node.naturalWidth > 0) onLoad();
    else node.addEventListener('load', onLoad, { once: true });
  }
  const onError = (): void => { node.style.opacity = ''; };
  node.addEventListener('error', onError);
  return {
    /** Anterior/siguiente: fundido, y al cerrar ya no hay miniatura a la que volver. */
    update(next: string): void {
      if (next === shownUrl) return;
      shownUrl = next;
      cancelViewerMotion();
      cancelAnimationFrame(frame);
      node.removeEventListener('load', onLoad);
      node.style.opacity = '';
      current = { image: node, origin: null };
      node.addEventListener('load', fade, { once: true });
    },
    destroy(): void {
      cancelAnimationFrame(frame);
      node.removeEventListener('load', onLoad);
      node.removeEventListener('load', fade);
      node.removeEventListener('error', onError);
      if (current?.image === node) current = null;
    },
  };
}

/** Velo que se apaga donde estaba el fondo del visor. */
function fadeScrim(backdrop: Element, host: Element): void {
  const style = getComputedStyle(backdrop);
  const veil = document.createElement('div');
  veil.setAttribute('aria-hidden', 'true');
  veil.dataset.viewerGhost = 'true';
  veil.style.cssText = `position:fixed;inset:0;z-index:55;pointer-events:none;background:${style.backgroundColor}`;
  host.appendChild(veil);
  run(veil, [{ opacity: style.opacity }, { opacity: 0 }], CLOSE_MS, () => veil.remove());
}

/** Se llama antes de desmontar el visor, con la foto todavía en pantalla. */
export function leaveViewer(overlay: HTMLElement | null): void {
  const shown = current;
  current = null;
  const host = overlay?.parentElement;
  if (!overlay || !host || !overlay.animate || reducedMotion() || document.documentElement.dataset.locked === 'true') {
    return cancelViewerMotion();
  }
  const opening = [...flights].find((flight) => flight.reverse);
  if (overlay.firstElementChild) fadeScrim(overlay.firstElementChild, host);
  if (opening) return opening.reverse?.();
  const image = shown?.image;
  const from = image && image.naturalWidth > 0 ? targetBox(image) : null;
  if (!image || !from) return;
  const origin = shown.origin;
  const to = origin ? originBox(origin) : null;
  if (origin && to) origin.style.opacity = '0';
  const end = to ? flightFrame(to, from) : { transform: 'scale(0.96)', opacity: 0 };
  const start = to ? { transform: 'none', clipPath: `inset(0px 0px round ${from.radius}px)` } : { transform: 'none', opacity: 1 };
  const zoom = zoomVisual(image);
  if (zoom) {
    // Con zoom, el vuelo parte del escenario visible y acaba en la miniatura
    // con la foto ya a 1x: recorta lo que sobra sin saltar ni deformar.
    const visible = stageBox(image, from);
    const { wrap, inner } = zoomCopyOf(image, visible, from, host, zoom);
    let startZoom: Keyframe;
    let endZoom: Keyframe;
    if (to) {
      const scale = Math.max(to.width / from.width, to.height / from.height);
      const insetX = Math.max(0, (visible.width - to.width / scale) / 2);
      const insetY = Math.max(0, (visible.height - to.height / scale) / 2);
      startZoom = { transform: 'none', clipPath: `inset(0px 0px round ${visible.radius}px)` };
      endZoom = {
        transform: flightFrame(to, from).transform,
        clipPath: `inset(${insetY}px ${insetX}px round ${to.radius / scale}px)`,
      };
    } else {
      wrap.style.borderRadius = `${visible.radius}px`;
      startZoom = { transform: 'none', opacity: 1 };
      endZoom = { transform: 'scale(0.96)', opacity: 0 };
    }
    const innerAnimation = inner.animate(
      [
        { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` },
        { transform: 'translate(0px, 0px) scale(1)' },
      ],
      { duration: CLOSE_MS, easing: EASE, fill: 'both' },
    );
    run(wrap, [startZoom, endZoom], CLOSE_MS, () => {
      innerAnimation.cancel();
      wrap.remove();
      if (origin) origin.style.opacity = '';
    });
    return;
  }
  const copy = copyOf(image, from, host);
  run(copy, [start, end], CLOSE_MS, () => { copy.remove(); if (origin) origin.style.opacity = ''; });
}
