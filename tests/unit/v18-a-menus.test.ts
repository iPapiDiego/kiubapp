/**
 * 1.8.0 · Tarea A · C1 y C2: menús sin temblor de geometría e iconos coherentes.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { MENU_ITEM_ICON, MENU_ITEM_ICON_DANGER, MENU_ITEM_STATE } from '../../src/scripts/menu-navigation';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

const STYLE_FILES = [
  'src/styles/desktop-glass.css',
  'src/styles/global.css',
  ...readdirSync(new URL('../../src/styles/themes', import.meta.url))
    .filter((name) => name.endsWith('.css'))
    .map((name) => `src/styles/themes/${name}`),
];

/** Propiedades que moverían o cambiarían el tamaño de una opción de menú. */
const GEOMETRY_PROPERTY =
  /(?:^|;)\s*(?:border(?:-[a-z-]+)?|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|width|height|min-width|min-height|max-width|max-height|transform|translate|scale|font-size|line-height|gap|flex)\s*:/;

interface CssRule { selector: string; body: string }

function rules(css: string): CssRule[] {
  const clean = stripComments(css);
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: match[1]!.trim(),
    body: match[2]!,
  }));
}

describe('C1 · los menús no cambian de caja con el foco', () => {
  test('ninguna regla con estado de menuitem altera borde, relleno, tamaño ni transform', () => {
    const offenders: string[] = [];
    for (const file of STYLE_FILES) {
      for (const rule of rules(read(file))) {
        if (!rule.selector.includes('menuitem')) continue;
        if (!/:(?:focus|hover|active)\b/.test(rule.selector)) continue;
        if (GEOMETRY_PROPERTY.test(rule.body)) offenders.push(`${file}: ${rule.selector}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('desktop-glass conserva el borde de los demás botones y separa el resaltado del menuitem', () => {
    const desktop = stripComments(read('src/styles/desktop-glass.css'));
    const buttonRule = rules(desktop).find((rule) =>
      rule.selector.includes("button.bg-primary:not([aria-label='Enviar mensaje'])")
      && rule.selector.includes('button.bg-surface-container-lowest'));
    expect(buttonRule).toBeDefined();
    expect(buttonRule!.selector).not.toContain('menuitem');
    expect(buttonRule!.body).toContain('border: 1px solid var(--color-outline-variant);');
    const menuFocus = rules(desktop).find((rule) =>
      rule.selector.includes("data-window-backdrop='desktop'")
      && rule.selector.includes(".glass-menu [role='menuitem']:focus"));
    expect(menuFocus).toBeDefined();
    expect(menuFocus!.selector).not.toContain('button.bg-primary');
    expect(menuFocus!.body).toContain('background-color:');
    expect(menuFocus!.body).not.toMatch(/\bborder\s*:/);
  });

  test('MENU_ITEM_STATE solo cambia resaltado y aro de teclado (outline no ocupa espacio)', () => {
    const tokens = MENU_ITEM_STATE.split(/\s+/);
    expect(tokens).toContain('focus:bg-surface-container-high');
    expect(tokens).toContain('focus:outline-none');
    expect(MENU_ITEM_STATE).toContain('in-data-[input=keyboard]:focus:outline-2');
    expect(MENU_ITEM_STATE).toContain('in-data-[input=keyboard]:focus:outline-primary');
    for (const token of tokens) {
      expect(token, token).not.toMatch(/^(?:border|ring-offset|p[xytrbl]?-|m[xytrbl]?-|h-|min-h-|w-|scale-|translate-|text-\[)/);
    }
  });
});

describe('C2 · iconos del menú como conjunto', () => {
  test('icono neutro que se acentúa con el foco y variante roja para Eliminar', () => {
    const icon = MENU_ITEM_ICON.split(/\s+/);
    expect(icon).toContain('h-[18px]');
    expect(icon).toContain('w-[18px]');
    expect(icon).toContain('text-on-surface-variant');
    expect(icon.some((token) => token === 'group-focus:text-primary' || token === 'group-hover:text-primary')).toBe(true);
    expect(icon).not.toContain('text-primary');
    const danger = MENU_ITEM_ICON_DANGER.split(/\s+/);
    expect(danger).toContain('h-[18px]');
    expect(danger).toContain('w-[18px]');
    expect(danger).toContain('text-error');
    expect(danger).not.toContain('text-primary');
  });

  test('MessageMenu y ContextMenu comparten trazo, tamaño y color; Eliminar en rojo', () => {
    const message = read('src/components/whatsapp/conversation/MessageMenu.svelte');
    const context = read('src/components/ui/ContextMenu.svelte');
    expect(message).toContain('MENU_ITEM_ICON');
    expect(message).toContain('MENU_ITEM_ICON_DANGER');
    expect(message).toMatch(/const ITEM = 'group[\s']/);
    expect(message).toContain("action.id === 'delete'");
    expect(context).toContain('MENU_ITEM_ICON');
    expect(context).toContain('MENU_ITEM_ICON_DANGER');
    expect(context).toMatch(/const ITEM = 'group[\s']/);
    expect(context).toMatch(/item\.danger \? MENU_ITEM_ICON_DANGER : MENU_ITEM_ICON/);
    for (const source of [message, context]) {
      expect(source).not.toContain('h-[18px] w-[18px] text-primary');
    }
    const global = stripComments(read('src/styles/global.css'));
    expect(global).toContain(".glass-menu [role='menuitem'] span[aria-hidden='true']");
    expect(global).toMatch(/\.glass-menu \[role='menuitem'\]:focus span\[aria-hidden='true'\]\s*\{\s*color: var\(--color-primary\);/);
    expect(global).toMatch(/\.glass-menu \[role='menuitem'\]\.text-error[^{]*\{\s*color: var\(--color-error\);/);
    const desktop = stripComments(read('src/styles/desktop-glass.css'));
    expect(desktop).toMatch(/\.glass-menu \[role='menuitem'\]\.text-error:focus\s*\{\s*color: var\(--color-error\);/);
  });

  test('los iconos de menú parten de la misma rejilla de 24 y el mismo peso', () => {
    const icons = [
      'image', 'play_circle', 'reply', 'sentiment_satisfied', 'forward', 'check_box', 'content_copy',
      'download', 'share', 'edit', 'push_pin', 'info', 'delete', 'chat', 'archive', 'done_all',
      'chat_bubble_fill', 'volume_off', 'volume_up', 'unarchive', 'donut_large', 'photo_library',
      'chevron_right', 'check', 'star', 'star_fill',
    ];
    for (const name of icons) {
      const svg = read(`src/assets/icons/${name}.svg`);
      expect(svg, name).toContain('viewBox="0 0 24 24"');
      expect(svg, name).toContain('fill="currentColor"');
      expect(svg, name).not.toMatch(/\bstroke=/);
      if (name === 'push_pin') {
        // El alfiler venía en otra rejilla (tocaba el borde inferior): se centra y escala al mismo margen.
        expect(svg).toContain('<g transform="translate(0.75 0.3) scale(0.9)">');
      } else {
        expect(svg, name).toContain('translate(0 24) scale(0.025)');
      }
    }
  });

  test('contraste AA en los 7 temas para texto, icono neutro, acento y Eliminar', () => {
    const themes = ['light', 'dark', 'grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'];
    const channel = (value: number): number => {
      const x = value / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (rgb: number[]): number =>
      channel(rgb[0]!) * 0.2126 + channel(rgb[1]!) * 0.7152 + channel(rgb[2]!) * 0.0722;
    const ratio = (a: number[], b: number[]): number => {
      const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (values[0]! + 0.05) / (values[1]! + 0.05);
    };
    const mix = (front: number[], back: number[], alpha: number): number[] =>
      front.map((value, index) => value * alpha + back[index]! * (1 - alpha));
    const parse = (hex: string): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const color = (css: string, name: string): number[] => {
      const value = css.match(new RegExp(`--color-${name}:\\s*#([0-9a-f]{6})`, 'i'))?.[1];
      if (!value) throw new Error(`falta --color-${name}`);
      return parse(value);
    };
    const glass = (css: string, name: string): number[] | null => {
      const value = css.match(new RegExp(`--${name}:\\s*#([0-9a-f]{6})`, 'i'))?.[1];
      return value ? parse(value) : null;
    };
    for (const id of themes) {
      const css = read(`src/styles/themes/${id}.css`);
      const base = glass(css, 'theme-glass-menu-c') ?? glass(css, 'glass-base')
        ?? color(css, 'surface-container-lowest');
      // Lo más desfavorable: 92 % del color del menú sobre blanco (desktop) o 96 % (prisma).
      const background = mix(base, [255, 255, 255], 0.92);
      for (const token of ['on-surface', 'on-surface-variant', 'primary', 'error']) {
        expect(ratio(color(css, token), background), `${id}: ${token} sobre menú`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
