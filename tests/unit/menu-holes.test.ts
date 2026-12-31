import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearMenuHoles, holePath, placeMenuHole, removeMenuHole } from '../../src/scripts/menu-holes';

type Rect = { left: number; top: number; width: number; height: number };

function element(rect: Rect) {
  const painted = new Map<string, string>();
  const node = {
    rect,
    painted,
    className: '',
    remove: () => {},
    style: {
      clipPath: '', cssText: '',
      setProperty: (name: string, value: string) => { painted.set(name, value); },
      removeProperty: (name: string) => { painted.delete(name); },
    },
    attributes: new Set<string>(),
    get offsetLeft() { return node.rect.left; },
    get offsetTop() { return node.rect.top; },
    get offsetWidth() { return node.rect.width; },
    get offsetHeight() { return node.rect.height; },
    getBoundingClientRect: () => ({
      ...node.rect, right: node.rect.left + node.rect.width, bottom: node.rect.top + node.rect.height,
    }),
    toggleAttribute: (name: string, on: boolean) => { if (on) node.attributes.add(name); else node.attributes.delete(name); },
  };
  return node;
}

const listeners = new Map<string, () => void>();
let content = element({ left: 72, top: 0, width: 900, height: 600 });
let rail = element({ left: 0, top: 0, width: 72, height: 600 });
let desktop = true;
let calm = false;
const root = { dataset: {} as Record<string, string>, classList: { contains: () => false } };
const globals = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};

beforeEach(() => {
  for (const name of ['document', 'window', 'getComputedStyle', 'matchMedia', 'ResizeObserver']) saved[name] = globals[name];
  content = element({ left: 72, top: 0, width: 900, height: 600 });
  rail = element({ left: 0, top: 0, width: 72, height: 600 });
  desktop = true;
  calm = false;
  root.dataset = { windowBackdrop: 'desktop' };
  globals.document = {
    documentElement: root,
    createElement: () => element({ left: 0, top: 0, width: 0, height: 0 }),
    body: { appendChild: () => {} },
    getElementById: (id: string) => (id === 'shell-content' ? content : id === 'nav-rail' ? rail : null),
  };
  globals.window = { addEventListener: (type: string, run: () => void) => listeners.set(type, run) };
  globals.getComputedStyle = () => ({ borderTopLeftRadius: '12px', getPropertyValue: (name: string) => `burbuja ${name}` });
  globals.matchMedia = () => ({ matches: calm });
  globals.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

afterEach(() => {
  clearMenuHoles();
  Object.assign(globals, saved);
});

const menu = (rect: Rect) => element(rect) as unknown as HTMLElement & ReturnType<typeof element>;

describe('huecos bajo los menús', () => {
  test('abre un hueco redondeado con coordenadas del contenedor y marca el menú', () => {
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    placeMenuHole(node);
    expect(content.style.clipPath).toStartWith('path(evenodd, "M-');
    expect(content.style.clipPath).toContain('M112 100H288A12 12 0 0 1 300 112');
    expect(rail.style.clipPath).toBe('');
    expect(node.attributes.has('data-hole')).toBe(true);
  });

  test('actualiza al recolocar y alcanza el rail si lo pisa', () => {
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    placeMenuHole(node);
    node.rect = { left: 40, top: 200, width: 200, height: 150 };
    placeMenuHole(node);
    expect(content.style.clipPath).not.toContain('M112 100');
    expect(content.style.clipPath).toContain('M-20 200H156');
    expect(rail.style.clipPath).toContain('M52 200H');
  });

  test('el menú toma la superficie de la burbuja recibida y la devuelve al cerrar', () => {
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    placeMenuHole(node);
    expect(node.painted.get('background-color')).toBe('burbuja background-color');
    expect(node.painted.get('border-color')).toBe('burbuja border-top-color');
    expect(node.painted.get('box-shadow')).toBe('burbuja box-shadow');
    expect(node.painted.get('backdrop-filter')).toBe('none');
    removeMenuHole(node);
    expect(node.painted.size).toBe(0);
  });

  test('dos menús a la vez dejan dos huecos y quitar uno conserva el otro', () => {
    const first = menu({ left: 172, top: 100, width: 100, height: 100 });
    const second = menu({ left: 400, top: 100, width: 100, height: 100 });
    placeMenuHole(first);
    placeMenuHole(second);
    expect(content.style.clipPath).toContain('M112 100');
    expect(content.style.clipPath).toContain('M340 100');
    removeMenuHole(first);
    expect(content.style.clipPath).not.toContain('M112 100');
    expect(content.style.clipPath).toContain('M340 100');
    removeMenuHole(second);
    expect(content.style.clipPath).toBe('');
  });

  test('dos huecos solapados no se rellenan entre sí', () => {
    const path = holePath([
      { left: 0, top: 0, width: 100, height: 100, radius: 12 },
      { left: 50, top: 50, width: 100, height: 100, radius: 12 },
    ]);
    // El segundo se recorta en piezas fuera del primero: ninguna empieza dentro de él.
    expect(path).not.toContain('M62 50');
    expect(path).toContain('M100 50');
    expect(path).toContain('M50 100');
  });

  test('un solape de un píxel (submenú pegado) conserva las esquinas redondeadas', () => {
    const path = holePath([
      { left: 0, top: 0, width: 100, height: 200, radius: 12 },
      { left: 99, top: 100, width: 100, height: 101, radius: 12 },
    ]);
    expect(path).toContain('M112 100H187A12 12 0 0 1 199 112V189A12 12 0 0 1 187 201H112A12 12 0 0 1 100 189');
  });

  test('redimensionar y bloquear limpian todo', () => {
    for (const event of ['resize', 'shell-lock-changed']) {
      const node = menu({ left: 172, top: 100, width: 200, height: 150 });
      placeMenuHole(node);
      listeners.get(event)!();
      expect(content.style.clipPath).toBe('');
      expect(node.attributes.has('data-hole')).toBe(false);
    }
  });

  test('red de seguridad: un menú desmontado sin avisar no deja agujero', () => {
    const gone = menu({ left: 172, top: 100, width: 200, height: 150 });
    const open = menu({ left: 500, top: 100, width: 200, height: 150 });
    placeMenuHole(gone);
    (gone as unknown as { isConnected: boolean }).isConnected = false;
    placeMenuHole(open);
    expect(content.style.clipPath).not.toContain('M112 100');
    expect(gone.attributes.has('data-hole')).toBe(false);
    expect(gone.painted.size).toBe(0);
    (open as unknown as { isConnected: boolean }).isConnected = false;
    listeners.get('resize')!();
    expect(content.style.clipPath).toBe('');
  });

  test('todo archivo que abre un hueco también lo cierra', async () => {
    const root_ = new URL('../../src/', import.meta.url).pathname;
    const missing: string[] = [];
    let users = 0;
    for await (const path of new Bun.Glob('**/*.{ts,svelte,astro}').scan(root_)) {
      if (path === 'scripts/menu-holes.ts') continue;
      const source = await Bun.file(root_ + path).text();
      if (!source.includes('placeMenuHole(')) continue;
      users += 1;
      if (!source.includes('removeMenuHole(')) missing.push(path);
    }
    expect(users).toBeGreaterThanOrEqual(9);
    expect(missing).toEqual([]);
  });

  test('«Más opciones» se mueve a body desde un envoltorio: no es el borde del bloque', async () => {
    // Mover el último nodo de un {#if} rompe el ancla de Svelte y la capa de cierre no vuelve.
    const source = await Bun.file(new URL('../../src/components/whatsapp/ChatListPane.svelte', import.meta.url)).text();
    expect(source).toMatch(/<div class="contents">\s*<div bind:this=\{menuEl\} use:listMenu[\s\S]*?<\/div>\s*<\/div>\s*\{\/if\}/);
  });

  test('sin escritorio, bloqueada o con alto contraste no hay hueco; en Linux de escritorio sí', () => {
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    const off = () => { placeMenuHole(node); expect(content.style.clipPath).toBe(''); };
    root.dataset = {};
    off();
    root.dataset = { windowBackdrop: 'desktop', locked: 'true' };
    off();
    root.dataset = { windowBackdrop: 'desktop' };
    calm = true;
    off();
    calm = false;
    root.classList.contains = () => true;
    placeMenuHole(node);
    expect(content.style.clipPath).toContain('M');
    expect(node.attributes.has('data-hole')).toBe(true);
    listeners.get('resize')!();
    root.classList.contains = () => false;
  });
});
