/**
 * Menús contextuales en Linux: usan el mismo hueco y la misma superficie que
 * en macOS cuando la ventana es de escritorio; fuera de ese caso (prisma,
 * bloqueo, transparencia reducida o alto contraste) conservan el fondo opaco.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { clearMenuHoles, placeMenuHole, removeMenuHole } from '../../src/scripts/menu-holes';
import { ACCENTS, DESKTOP_THEMES, contrast, menuInfo, stripComments } from '../fixtures/menu-glass-model';

type Rect = { left: number; top: number; width: number; height: number };

function element(rect: Rect) {
  const painted = new Map<string, string>();
  const priorities = new Map<string, string>();
  const node = {
    rect,
    painted,
    priorities,
    className: '',
    remove: () => {},
    style: {
      clipPath: '', cssText: '',
      setProperty: (name: string, value: string, priority = '') => {
        painted.set(name, value);
        priorities.set(name, priority);
      },
      removeProperty: (name: string) => { painted.delete(name); priorities.delete(name); },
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

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const listeners = new Map<string, () => void>();
let content = element({ left: 72, top: 0, width: 900, height: 600 });
let rail = element({ left: 0, top: 0, width: 72, height: 600 });
let root = {
  dataset: {} as Record<string, string>,
  classes: new Set<string>(),
  classList: { contains(name: string) { return root.classes.has(name); } },
};
let calm = false;
let created: ReturnType<typeof element>[] = [];
const globals = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};

beforeEach(() => {
  for (const name of ['document', 'window', 'getComputedStyle', 'matchMedia', 'ResizeObserver']) saved[name] = globals[name];
  content = element({ left: 72, top: 0, width: 900, height: 600 });
  rail = element({ left: 0, top: 0, width: 72, height: 600 });
  root = {
    dataset: { windowBackdrop: 'desktop' },
    classes: new Set(['platform-linux', 'linux-transparent', 'linux-blur']),
    classList: { contains(name: string) { return root.classes.has(name); } },
  };
  calm = false;
  created = [];
  globals.document = {
    documentElement: root,
    createElement: () => {
      const sample = element({ left: 0, top: 0, width: 0, height: 0 });
      created.push(sample);
      return sample;
    },
    body: { appendChild: () => {} },
    getElementById: (id: string) => (id === 'shell-content' ? content : id === 'nav-rail' ? rail : null),
  };
  globals.window = { addEventListener: (type: string, run: () => void) => { listeners.set(type, run); } };
  globals.getComputedStyle = (node: { className?: string }) => ({
    borderTopLeftRadius: '12px',
    getPropertyValue: (name: string) => `${node.className}: ${name}`,
  });
  globals.matchMedia = () => ({ matches: calm });
  globals.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

afterEach(() => {
  clearMenuHoles();
  Object.assign(globals, saved);
});

const menu = (rect: Rect) => element(rect) as unknown as HTMLElement & ReturnType<typeof element>;

describe('menús de escritorio en Linux: mismo hueco y superficie que macOS', () => {
  test('abre el hueco en shell-content y nav-rail, con o sin linux-transparent y linux-blur', () => {
    for (const classes of [
      ['platform-linux'],
      ['platform-linux', 'linux-transparent'],
      ['platform-linux', 'linux-transparent', 'linux-blur'],
    ]) {
      root.classes = new Set(classes);
      const node = menu({ left: 40, top: 100, width: 200, height: 150 });
      placeMenuHole(node);
      expect(node.attributes.has('data-hole'), classes.join(',')).toBe(true);
      expect(content.style.clipPath).toStartWith('path(evenodd, "M-');
      expect(content.style.clipPath).toContain('M-20 100H156A12 12 0 0 1 168 112');
      expect(rail.style.clipPath).toContain('M52 100H');
      removeMenuHole(node);
      expect(content.style.clipPath).toBe('');
      expect(rail.style.clipPath).toBe('');
    }
  });

  test('copia la superficie de la burbuja recibida, sin filtro ni sombra de texto, como en macOS', () => {
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    placeMenuHole(node);
    const surface = [
      ['background-color', 'glass-bubble-in menu-hole-sample: background-color'],
      ['background-image', 'glass-bubble-in menu-hole-sample: background-image'],
      ['border-color', 'glass-bubble-in menu-hole-sample: border-top-color'],
      ['border-width', 'glass-bubble-in menu-hole-sample: border-top-width'],
      ['box-shadow', 'glass-bubble-in menu-hole-sample: box-shadow'],
    ];
    for (const [property, expected] of surface) {
      expect(node.painted.get(property), property).toBe(expected);
      expect(node.priorities.get(property), `${property} !important`).toBe('important');
    }
    for (const property of ['backdrop-filter', '-webkit-backdrop-filter', 'text-shadow']) {
      expect(node.painted.get(property), property).toBe('none');
      expect(node.priorities.get(property), `${property} !important`).toBe('important');
    }
    // La muestra lleva la marca que Linux conserva con brillo (la burbuja del chat sigue plana).
    expect(created.at(-1)?.className).toBe('glass-bubble-in menu-hole-sample');
    removeMenuHole(node);
    expect(node.painted.size).toBe(0);
    expect(node.attributes.has('data-hole')).toBe(false);
  });

  test('menú y submenú («Silenciar») abren dos huecos y al cerrar no queda ningún clip-path', () => {
    const parent = menu({ left: 172, top: 100, width: 200, height: 220 });
    const child = menu({ left: 371, top: 160, width: 180, height: 120 });
    placeMenuHole(parent);
    placeMenuHole(child);
    expect(content.style.clipPath).toContain('M112 100');
    expect(content.style.clipPath).toContain('M312 160');
    expect(parent.attributes.has('data-hole')).toBe(true);
    expect(child.attributes.has('data-hole')).toBe(true);
    removeMenuHole(child);
    expect(content.style.clipPath).toContain('M112 100');
    expect(content.style.clipPath).not.toContain('M312 160');
    removeMenuHole(parent);
    expect(content.style.clipPath).toBe('');
    expect(rail.style.clipPath).toBe('');
  });

  test('sin hueco (prisma, bloqueo, transparencia reducida o alto contraste) vuelve la superficie opaca', () => {
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    const off = (): void => {
      placeMenuHole(node);
      expect(content.style.clipPath).toBe('');
      expect(rail.style.clipPath).toBe('');
      expect(node.attributes.has('data-hole')).toBe(false);
      expect(node.painted.size).toBe(0);
    };
    root.dataset = { windowBackdrop: 'prism' };
    off();
    root.dataset = { windowBackdrop: 'desktop', locked: 'true' };
    off();
    root.dataset = { windowBackdrop: 'desktop' };
    calm = true;
    off();
  });

  test('macOS conserva exactamente el mismo hueco y la misma muestra', () => {
    root.classes = new Set(['platform-macos']);
    const node = menu({ left: 172, top: 100, width: 200, height: 150 });
    placeMenuHole(node);
    expect(content.style.clipPath).toContain('M112 100');
    expect(created.at(-1)?.className).toBe('glass-bubble-in menu-hole-sample');
  });
});

describe('CSS de menús en Linux: superficie, foco y contraste', () => {
  const menuCss = stripComments(read('src/styles/glass-menu.css'));
  const linuxCss = stripComments(read('src/styles/linux.css'));
  const holesTs = read('src/scripts/menu-holes.ts');
  const appShell = read('src/layouts/AppShell.astro');

  test('el hueco ya no excluye Linux y solo se abre en escritorio, desbloqueado y sin CALM', () => {
    const eligible = holesTs.slice(holesTs.indexOf('function eligible()'), holesTs.indexOf('/** Caja sin la escala'));
    expect(eligible).toContain("dataset.windowBackdrop === 'desktop'");
    expect(eligible).toContain("dataset.locked !== 'true'");
    expect(eligible).toContain('!matchMedia(CALM).matches');
    expect(eligible).not.toContain('platform-linux');
    expect(holesTs).toContain("const CALM = '(prefers-reduced-transparency: reduce), (prefers-contrast: more)';");
    expect(holesTs).not.toContain('requestAnimationFrame');
  });

  test('Linux conserva la superficie opaca y sin filtro cuando no hay hueco, y nunca usa backdrop-filter', () => {
    expect(linuxCss).toContain('-webkit-backdrop-filter: none !important;');
    expect(linuxCss).toContain('backdrop-filter: none !important;');
    const fallback = menuCss.slice(menuCss.indexOf("html.platform-linux :is("), menuCss.indexOf('/* Sin transparencia:'));
    expect(fallback).toContain('--glass-menu-alpha: 100%;');
    expect(fallback).toContain('--glass-menu-filter: none;');
    // Las reglas de escritorio con relleno/desenfoque siguen sin aplicarse en Linux.
    for (const marker of [
      "html[data-window-backdrop='desktop']:not(.platform-linux):root:root:root:root:root:root :is(",
      "html[data-window-backdrop='desktop']:not(.platform-linux):root:root:root:root:root:root[data-specular='off'] :is(",
      "html[data-window-backdrop='desktop']:not(.platform-linux):root:root:root:root:root:root[data-glass-extreme='on'] :is(",
    ]) {
      expect(menuCss).toContain(marker);
    }
    // La muestra del hueco conserva el brillo de la burbuja en Linux; las burbujas del chat siguen planas.
    expect(linuxCss).toContain('.glass-bubble-in:not(.menu-hole-sample)');
    expect(linuxCss).toMatch(/\.glass-bubble-in:not\(\.menu-hole-sample\)[\s\S]*?box-shadow: none !important;/);
  });

  test('la opción resaltada con hueco usa el estilo de macOS también en Linux; Eliminar sigue en rojo', () => {
    const rowMarker = "[data-hole].glass-menu [role='menuitem']:focus:not(.text-error)";
    const rowStart = menuCss.indexOf(rowMarker);
    expect(rowStart).toBeGreaterThan(0);
    const rowSelector = menuCss.slice(menuCss.lastIndexOf('\n', rowStart) + 1, rowStart);
    expect(rowSelector, 'la regla ya no está recortada a macOS').not.toContain('platform-linux');
    expect(rowSelector).toContain("html[data-window-backdrop='desktop']");
    const activeStart = menuCss.indexOf('{', rowStart) + 1;
    const active = menuCss.slice(activeStart, menuCss.indexOf('}', activeStart) + 1);
    expect(active).toContain('background-color: var(--glass-menu-row-bg) !important;');
    expect(active).toContain('box-shadow: inset 0 0 0 1px var(--theme-glass-bubble-in-border, var(--color-outline-variant)) !important;');
    expect(menuCss).toContain('--glass-menu-row-bg: var(--color-active-container, var(--color-secondary-container));');
    expect(menuCss).toContain("html[data-window-backdrop='desktop'][data-accent][data-theme]:root:root {");
    expect(menuCss).toContain('--glass-menu-row-bg: color-mix(in srgb, var(--accent-deep) 85%, transparent);');
    const danger = menuCss.slice(menuCss.indexOf("[role='menuitem'].text-error:focus"), menuCss.indexOf("[role='menuitem'].text-error:focus") + 400);
    expect(danger).toContain('background-color: var(--glass-menu-danger-focus-bg) !important;');
    expect(danger).toContain('color: var(--glass-menu-error) !important;');
  });

  test('el aro de foco en Linux: sin aro grueso con ratón/foco programático y visible con teclado', () => {
    // El aro verde grueso viene de la regla global sin capa de AppShell.astro;
    // se conserva para el resto de la app y solo se especializa dentro de los menús.
    expect(appShell).toContain(':focus-visible {\n    outline: 3px solid var(--color-primary);');
    const pointerRule = linuxCss.slice(
      linuxCss.indexOf("html.platform-linux :is(.glass-menu, .glass-float.fixed) [role='menuitem']:focus"),
      linuxCss.indexOf('}', linuxCss.indexOf("html.platform-linux :is(.glass-menu, .glass-float.fixed) [role='menuitem']:focus")) + 1,
    );
    expect(pointerRule).toContain('outline: none');
    const keyboardStart = linuxCss.indexOf("html.platform-linux :is(.glass-menu, .glass-float.fixed)[data-input='keyboard']");
    const keyboardRule = linuxCss.slice(keyboardStart, linuxCss.indexOf('}', keyboardStart) + 1);
    expect(keyboardStart).toBeGreaterThan(-1);
    expect(keyboardRule).toContain('outline: 2px solid var(--color-primary)');
    expect(keyboardRule).toContain('outline-offset: -2px');
    // El foco de teclado debe verse: el color primario del menú supera 3:1 sobre su superficie.
    for (const theme of DESKTOP_THEMES) {
      for (const accent of ACCENTS) {
        const info = menuInfo(theme, accent, 'neutral');
        expect(contrast(info.primaryIcon, info.surface), `${theme}/${accent}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test('los cinco temas de escritorio y el acento llegan al hueco con color, borde y brillo propios', () => {
    for (const theme of DESKTOP_THEMES) {
      const css = stripComments(read(`src/styles/themes/${theme}.css`));
      expect(css, `${theme}: color de burbuja recibida`).toMatch(/--theme-glass-bubble-in-c:/);
      expect(css, `${theme}: borde de burbuja recibida`).toMatch(/--theme-glass-bubble-in-border:/);
      expect(css, `${theme}: brillo de burbuja recibida`).toMatch(/--theme-glass-bubble-in-shadow:/);
    }
    // El acento no toca la superficie de la burbuja: solo el resaltado de la fila.
    expect(menuCss).toMatch(/--glass-menu-row-bg: color-mix\(in srgb, var\(--accent-deep\) 85%, transparent\)/);
  });
});
