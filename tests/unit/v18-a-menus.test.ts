/**
 * 1.8.0 · Tarea A · C1 y C2: menús sin temblor de geometría e iconos coherentes.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { MENU_ITEM_ICON, MENU_ITEM_ICON_DANGER, MENU_ITEM_STATE } from '../../src/scripts/menu-navigation';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';
import { DESKTOP_THEMES, LEVELS, STYLES, WHERES, clamp01, directBackdrop, menuInfo, mix, renderMenu, renderMenuOnBackdrop, contrast as menuContrast } from '../fixtures/menu-glass-model';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const expandedGlobal = expandedGlobalCss();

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
      for (const rule of rules(file === 'src/styles/global.css' ? expandedGlobal : read(file))) {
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
    const global = stripComments(expandedGlobal);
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

  test('contraste AA en los 7 temas para texto, icono neutro, acento, Eliminar y resaltado', () => {
    const themes = ['light', 'dark', 'grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'] as const;
    for (const id of themes) {
      const info = menuInfo(id, 'theme', 'neutral');
      expect(info.danger[0], `${id}: Eliminar resaltado rojizo`).toBeGreaterThan(info.danger[1] * 1.15);
      expect(info.danger[0], `${id}: Eliminar resaltado rojizo`).toBeGreaterThan(info.danger[2] * 1.15);
      expect(menuContrast(info.error, info.danger), `${id}: texto Eliminar en su resaltado`).toBeGreaterThanOrEqual(4.5);
      expect(menuContrast(info.errorIcon, info.danger), `${id}: icono Eliminar en su resaltado`).toBeGreaterThanOrEqual(3);
      const desktop = (DESKTOP_THEMES as readonly string[]).includes(id);
      const wheres = desktop ? WHERES : (['webWhite', 'webBlack'] as const);
      for (const level of LEVELS) {
        for (const style of STYLES) {
          if ((level === 0 || level === 1) && style.name !== 'translucent') continue;
          for (const where of wheres) {
            // El escritorio directo por encima de 60 % se rige por la regla de
            // «igual o más contraste que la lista de chats» (glass-menu-theme).
            if (desktop && (where === 'deskWhite' || where === 'deskBlack') && level > 0.6) continue;
            let result = renderMenu(id, 'theme', 'neutral', level, style.offset, where);
            if (desktop && (where === 'deskWhite' || where === 'deskBlack')) {
              // El escritorio pasa por el backdrop-filter (Chromium); con el velo
              // de la ventana y el filtro real se comprueba el AA pintado.
              const base = menuInfo(id, 'theme', 'neutral');
              const effective = clamp01(level + style.offset * clamp01((1 - level) / 0.4));
              const dense = clamp01((0.6 - effective) / 0.6);
              const fade = clamp01((1 - effective) / 0.4);
              const windowAlpha = base.windowVeil * fade + (1 - base.windowVeil) * dense;
              const backdrop = mix(base.veilColor, where === 'deskWhite' ? [255, 255, 255] : [0, 0, 0], windowAlpha);
              const painted = renderMenuOnBackdrop(id, 'theme', 'neutral', level, style.offset, style.name, backdrop, true);
              result = { info: painted.info, normal: painted.menu, focus: painted.focus, danger: painted.info.danger, alpha: painted.alpha, dialog: painted.menu };
            }
            expect(result, `${id}/${where}`).not.toBeNull();
            const { normal: background, focus } = result!;
            const colors = result!.info;
            const label = `${id}/${level}/${style.name}/${where}`;
            for (const key of ['text', 'muted', 'error'] as const) {
              expect(menuContrast(colors[key], background), `${label}: ${key}`).toBeGreaterThanOrEqual(4.5);
              expect(menuContrast(colors[key], focus), `${label}: ${key} en resaltado`).toBeGreaterThanOrEqual(4.5);
            }
            expect(menuContrast(colors.primaryIcon, background), `${label}: icono`).toBeGreaterThanOrEqual(3);
            expect(menuContrast(colors.primaryIcon, focus), `${label}: icono en resaltado`).toBeGreaterThanOrEqual(3);
            expect(menuContrast(colors.errorIcon, background), `${label}: icono Eliminar`).toBeGreaterThanOrEqual(3);
            expect(menuContrast(colors.errorIcon, focus), `${label}: icono Eliminar en resaltado`).toBeGreaterThanOrEqual(3);
          }
        }
      }
      for (const backdrop of [[255, 255, 255], [0, 0, 0]] as [number, number, number][]) {
        const direct = directBackdrop(id, 'theme', 'neutral', backdrop);
        const label = `${id} sobre ${backdrop[0] ? 'blanco' : 'negro'}`;
        expect(menuContrast(direct.focus, direct.normal), `${label}: resaltado visible`).toBeGreaterThanOrEqual(1.3);
        expect(menuContrast(direct.info.danger, direct.normal), `${label}: resaltado de Eliminar visible`).toBeGreaterThanOrEqual(1.3);
      }
    }
  });
});
