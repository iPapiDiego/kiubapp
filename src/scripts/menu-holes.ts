/**
 * Huecos bajo los menús de escritorio (macOS y Linux): el contenido de la app
 * no se pinta bajo cada menú abierto (`clip-path`), así su superficie (la de
 * la burbuja recibida) queda sobre el mismo velo de ventana que un mensaje,
 * sin filtro ni relleno oscuro. El velo vive en `#app-shell` y no se recorta.
 */
export interface Hole {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
}

const CONTAINERS = ['shell-content', 'nav-rail'];
/** Margen del contorno exterior: no recorta lo que sobresale del contenedor. */
const BLEED = 2000;
const THIN = 4;
const CALM = '(prefers-reduced-transparency: reduce), (prefers-contrast: more)';

const menus = new Set<HTMLElement>();
const listening = new WeakSet<object>();
let observer: ResizeObserver | null = null;

interface Piece extends Hole {
  /** Radios: arriba izquierda, arriba derecha, abajo derecha, abajo izquierda. */
  corners: [number, number, number, number];
}

function piece(source: Piece, left: number, top: number, right: number, bottom: number): Piece {
  const r = source.left + source.width;
  const b = source.top + source.height;
  const keep = (index: number, x: boolean, y: boolean): number => (x && y ? source.corners[index] : 0);
  const atLeft = left === source.left;
  const atTop = top === source.top;
  return {
    left, top, width: right - left, height: bottom - top, radius: source.radius,
    corners: [
      keep(0, atLeft, atTop), keep(1, right === r, atTop),
      keep(2, right === r, bottom === b), keep(3, atLeft, bottom === b),
    ],
  };
}

/** Lo que queda de `a` fuera del rectángulo `b`: con evenodd, solaparse rellenaría. */
function subtract(a: Piece, b: Hole): Piece[] {
  const right = a.left + a.width;
  const bottom = a.top + a.height;
  const x1 = Math.max(a.left, b.left);
  const y1 = Math.max(a.top, b.top);
  const x2 = Math.min(right, b.left + b.width);
  const y2 = Math.min(bottom, b.top + b.height);
  if (x1 >= x2 || y1 >= y2) return [a];
  // Solape mínimo (submenú pegado al menú): se recorta el borde y siguen las cuatro esquinas.
  if (x2 - x1 <= THIN && x1 === a.left) return [{ ...a, left: x2, width: right - x2 }];
  if (x2 - x1 <= THIN && x2 === right) return [{ ...a, width: x1 - a.left }];
  const rest: Piece[] = [];
  if (a.top < y1) rest.push(piece(a, a.left, a.top, right, y1));
  if (y2 < bottom) rest.push(piece(a, a.left, y2, right, bottom));
  if (a.left < x1) rest.push(piece(a, a.left, y1, x1, y2));
  if (x2 < right) rest.push(piece(a, x2, y1, right, y2));
  return rest;
}

function outline({ left, top, width, height, corners }: Piece): string {
  const right = left + width;
  const bottom = top + height;
  const [tl, tr, br, bl] = corners.map((value) => Math.min(value, width / 2, height / 2));
  const arc = (r: number, x: number, y: number): string => (r ? `A${r} ${r} 0 0 1 ${x} ${y}` : '');
  return `M${left + tl} ${top}H${right - tr}${arc(tr, right, top + tr)}V${bottom - br}`
    + `${arc(br, right - br, bottom)}H${left + bl}${arc(bl, left, bottom - bl)}V${top + tl}`
    + `${arc(tl, left + tl, top)}Z`;
}

/** Trazo `evenodd`: un contorno amplio menos cada hueco redondeado. */
export function holePath(holes: Hole[]): string {
  const done: Hole[] = [];
  let path = `M-${BLEED} -${BLEED}H${BLEED * 3}V${BLEED * 3}H-${BLEED}Z`;
  for (const hole of holes) {
    const r = hole.radius;
    let pieces: Piece[] = [{ ...hole, corners: [r, r, r, r] }];
    for (const other of done) pieces = pieces.flatMap((item) => subtract(item, other));
    path += pieces.map(outline).join('');
    done.push(hole);
  }
  return path;
}

function eligible(): boolean {
  const root = document.documentElement;
  return root.dataset.windowBackdrop === 'desktop'
    && root.dataset.locked !== 'true'
    && !matchMedia(CALM).matches;
}

/** Caja sin la escala de la animación de entrada (los menús son `fixed` en `body`). */
function boxOf(menu: HTMLElement): Hole {
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const radius = parseFloat(getComputedStyle(menu).borderTopLeftRadius) || 0;
  return {
    left: menu.offsetLeft, top: menu.offsetTop, width, height,
    radius: Math.min(radius, width / 2, height / 2),
  };
}

/** Lo que hace que una burbuja recibida se vea como se ve: color, borde y brillo. */
const SURFACE = [
  ['background-color', 'background-color'], ['background-image', 'background-image'],
  ['border-color', 'border-top-color'], ['border-width', 'border-top-width'], ['box-shadow', 'box-shadow'],
] as const;

const NO_FILTER = ['backdrop-filter', '-webkit-backdrop-filter', 'text-shadow'];

/**
 * Copia al menú la superficie ya calculada de una burbuja recibida: así sigue
 * al tema, la Transparencia, el estilo y el brillo sin repetir sus reglas.
 */
function paint(menu: HTMLElement): void {
  const sample = document.createElement('div');
  // La marca conserva en Linux el brillo de la muestra; la burbuja del chat sigue plana.
  sample.className = 'glass-bubble-in menu-hole-sample';
  sample.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none';
  document.body.appendChild(sample);
  const computed = getComputedStyle(sample);
  // Sin filtro: desenfocar metería en el hueco el contenido de alrededor.
  for (const property of NO_FILTER) menu.style.setProperty(property, 'none', 'important');
  for (const [property, source] of SURFACE) {
    menu.style.setProperty(property, computed.getPropertyValue(source), 'important');
  }
  sample.remove();
}

/** Cierra el hueco visualmente: el menú vuelve a la superficie de su CSS. */
function release(menu: HTMLElement): void {
  menu.toggleAttribute('data-hole', false);
  for (const [property] of SURFACE) menu.style.removeProperty(property);
  for (const property of NO_FILTER) menu.style.removeProperty(property);
}

/** Red de seguridad: un menú desmontado sin avisar no deja agujero. */
function prune(): void {
  for (const menu of menus) {
    if (menu.isConnected !== false) continue;
    release(menu);
    observer?.unobserve(menu);
    menus.delete(menu);
  }
}

function render(): void {
  prune();
  const boxes = [...menus].map(boxOf);
  for (const id of CONTAINERS) {
    const container = document.getElementById(id);
    if (!container) continue;
    const area = container.getBoundingClientRect();
    const holes = boxes
      .filter((box) => box.left < area.right && box.left + box.width > area.left
        && box.top < area.bottom && box.top + box.height > area.top)
      .map((box) => ({ ...box, left: box.left - area.left, top: box.top - area.top }));
    container.style.clipPath = holes.length ? `path(evenodd, "${holePath(holes)}")` : '';
  }
}

function listen(): void {
  if (listening.has(window)) return;
  listening.add(window);
  window.addEventListener('resize', clearMenuHoles);
  window.addEventListener('shell-lock-changed', clearMenuHoles);
}

/** Abre o actualiza el hueco de un menú ya colocado. Llamar al colocar y al recolocar. */
export function placeMenuHole(menu: HTMLElement): void {
  if (!eligible()) {
    removeMenuHole(menu);
    return;
  }
  listen();
  menus.add(menu);
  paint(menu);
  menu.toggleAttribute('data-hole', true);
  observer ??= typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(render);
  observer?.observe(menu, { box: 'border-box' });
  render();
}

/** Cierra el hueco de un menú. Llamar siempre al desmontarlo. */
export function removeMenuHole(menu: HTMLElement): void {
  if (!menus.delete(menu)) return;
  release(menu);
  observer?.unobserve(menu);
  render();
}

/** Quita todos los huecos (redimensionar, bloquear): no queda ningún `clip-path`. */
export function clearMenuHoles(): void {
  for (const menu of menus) release(menu);
  menus.clear();
  observer?.disconnect();
  observer = null;
  render();
}
