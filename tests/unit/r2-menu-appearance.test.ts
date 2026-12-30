/**
 * Ronda 2 · Apariencia: los menús siguen en vivo a la ventana (transparencia,
 * estilo, desenfoque, saturación, acento, tono, brillo especular y contraste).
 * Esta prueba falla si el menú deja de depender de la transparencia, del acento
 * o del estilo de ventana.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';
import {
  CSS, DESKTOP_THEMES, LEVELS, STYLES, WHERES, menuInfo, renderMenu, resolvedHex, themeRoot,
} from '../fixtures/menu-glass-model';

const css = expandedGlobalCss();
const menu = readFileSync('src/styles/glass-menu.css', 'utf8');
const desktop = readFileSync('src/styles/desktop-glass.css', 'utf8');
const strip = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '');

describe('ronda 2 · los menús siguen la Apariencia en vivo', () => {
  test('la opacidad del menú sale de --desktop-dense y --desktop-fade, sin suelos que la hagan subir', () => {
    expect(menu).toContain('var(--desktop-dense)');
    expect(menu).toContain('var(--desktop-fade)');
    expect(menu).toContain('--glass-menu-fade-o: var(--theme-glass-menu-o, 35%)');
    expect(menu).toContain('--glass-menu-dense-o: var(--theme-glass-menu-dense-o, min(100%, calc(var(--glass-menu-fade-o) + 60%)))');
    expect(menu).toContain('--glass-menu-end-o: var(--theme-glass-menu-end-o, 25%)');
    expect(menu).toContain('--glass-menu-panel-o');
    expect(menu).not.toContain('--glass-menu-aa-o');
    expect(menu).not.toContain('--glass-menu-floor');
    expect(menu).not.toContain('--theme-glass-menu-focus-bg: #3a3a3a');
    // Un tema nuevo no necesita declarar nada de menús; Claro y Oscuro conservan su 96 % opcional.
    expect(menu).toContain('--glass-menu-opacity: var(--theme-glass-menu-static-o, var(--theme-glass-menu-o, 96%));');
    for (const theme of ['light', 'dark'] as const) {
      expect(resolvedHex(themeRoot(theme), '--glass-base')).toBeTruthy();
      expect(themeRoot(theme).get('--theme-glass-menu-o'), theme).toBe('96%');
    }
    expect(desktop).toContain('--desktop-blur');
    expect(desktop).toContain('--desktop-saturation');
  });

  test('el filtro del menú usa el desenfoque y la saturación de la ventana y atenúa el fondo', () => {
    expect(menu).toContain('--glass-menu-blur: var(--desktop-blur');
    expect(menu).toContain('--glass-menu-saturation: var(--desktop-saturation');
    expect(menu).toContain('--glass-menu-saturation: calc(var(--desktop-saturation, var(--theme-glass-saturation, 100%)) * 2.2);');
    expect(menu).toMatch(/--glass-menu-filter:[^;]*blur\([^)]*\)[^;]*saturate\([^)]*\)[^;]*brightness\([^)]*\)[^;]*contrast\([^)]*\)/);
    expect(CSS.blurs.menuUsesDesktop && CSS.blurs.menuUsesSaturation).toBe(true);
    expect(CSS.blurs.base).toBe(17);
    expect(CSS.blurs.satin).toBe(26);
    expect(CSS.blurs.arctic).toBe(17);
    expect(desktop).toMatch(/\[data-glass='arctic'\]:root \{[\s\S]*?--desktop-saturation: 160%/);
    expect(CSS.brightness).toBeLessThan(0.45);
    expect(CSS.contrast).toBeGreaterThanOrEqual(1);
    expect(menu).toContain('brightness(var(--theme-glass-menu-brightness, 0.42)) contrast(var(--theme-glass-menu-contrast, 1))');
    expect(menu).toContain('--glass-menu-veil: var(--theme-glass-menu-veil, var(--cp-10, transparent));');
  });

  test('el color sale de la receta del tema y el resaltado del activo/acento; specular y extrema cuentan', () => {
    expect(menu).toContain('--glass-menu-theme: var(--theme-glass-menu-base, var(--window-fallback, var(--glass-base)))');
    expect(menu).toContain('var(--glass-menu-tint-color) var(--glass-menu-tint-o)');
    expect(menu).toContain('var(--glass-tone, var(--glass-menu-tinted))');
    expect(menu).toContain('--glass-menu-tone-mix: var(--theme-glass-menu-tone-mix, 12%);');
    expect(menu).toContain('--glass-menu-accent-mix: var(--theme-glass-menu-accent-mix, 0%);');
    expect(menu).toContain('--glass-menu-accent: var(--theme-glass-bubble-out-c, var(--color-secondary-container))');
    expect(menu).toContain('--glass-menu-active:');
    expect(menu).toContain('--glass-menu-focus-color: color-mix(');
    expect(menu).toContain('--glass-menu-focus-bg:');
    expect(menu).toMatch(/color-mix\(in srgb, var\(--glass-menu-focus-color\) var\(--glass-menu-focus-o/);
    expect(menu).toContain("html[data-scheme='light']");
    expect(menu).toContain("html[data-window-backdrop='desktop'][data-specular='off']");
    expect(menu).toMatch(/data-specular='off'\]:root \{[\s\S]*?--glass-menu-layers: linear-gradient\(var\(--glass-menu-veil\), var\(--glass-menu-veil\)\)/);
    expect(menu).toMatch(/data-specular='off'\]:root \{[\s\S]*?--glass-menu-shadow: none/);
    expect(menu).toContain("html[data-window-backdrop='desktop'][data-glass-extreme='on']");
    expect(menu).toContain('--desktop-extreme');
    for (const theme of DESKTOP_THEMES) {
      expect(themeRoot(theme).has('--theme-glass-menu-focus-bg'), theme).toBe(false);
    }
    // Cristal puro: base = velo de la ventana + velo blanco de las burbujas, sin tinte de acento.
    const crisp = themeRoot('cristal-puro');
    expect(crisp.get('--theme-glass-menu-base')).toBe('var(--window-veil-color, var(--window-fallback))');
    expect(crisp.get('--theme-glass-menu-tone-mix')).toBe('0%');
    expect(crisp.get('--theme-glass-menu-lift-o')).toBe('40%');
    expect(crisp.get('--theme-glass-menu-veil')).toContain('rgb(255 255 255 / 14%)');
    expect(menu).not.toMatch(/--glass-menu-accent-mix:\s*[1-9]/);
    // Cristal puro resalta con su color activo (primary-container), no con --color-active-container (#3a3a3a).
    expect(crisp.get('--theme-glass-menu-active')).toBe('var(--color-primary-container)');
  });

  test('el menú renderizado cambia al mover la transparencia, al cambiar el acento y al cambiar el estilo', () => {
    const crisp = menuInfo('cristal-puro', 'theme', 'neutral');
    expect(crisp.alphaAt(0, 0)).toBeCloseTo(0.95, 2);
    expect(crisp.alphaAt(0.6, 0)).toBeCloseTo(0.28, 2);
    expect(crisp.alphaAt(0.6, 0)).toBeGreaterThanOrEqual(0.25);
    expect(crisp.alphaAt(0.6, 0)).toBeLessThanOrEqual(0.31);
    expect(crisp.alphaAt(1, 0)).toBeCloseTo(0.15, 2);
    expect(crisp.alphaAt(1, 0)).toBeGreaterThanOrEqual(0.12);
    expect(crisp.alphaAt(1, 0)).toBeLessThanOrEqual(0.18);
    expect(crisp.alphaAt(0.6, 0)).toBeLessThan(crisp.alphaAt(0.3, 0));
    expect(crisp.alphaAt(1, 0)).toBeLessThan(crisp.alphaAt(0.6, 0));
    // Otros temas de escritorio: 60 y 100 en los rangos pedidos y siempre decrecientes.
    for (const theme of ['macos', 'cristal-oscuro'] as const) {
      const info = menuInfo(theme, 'theme', 'neutral');
      expect(info.alphaAt(0.6, 0)).toBeGreaterThanOrEqual(0.45);
      expect(info.alphaAt(0.6, 0)).toBeLessThanOrEqual(0.55);
      expect(info.alphaAt(1, 0)).toBeGreaterThanOrEqual(0.3);
      expect(info.alphaAt(1, 0)).toBeLessThanOrEqual(0.4);
      expect(info.alphaAt(1, 0)).toBeLessThan(info.alphaAt(0.6, 0));
    }
    for (const theme of ['grafito-oscuro', 'oled'] as const) {
      const info = menuInfo(theme, 'theme', 'neutral');
      expect(info.alphaAt(0, 0)).toBe(1);
      expect(info.alphaAt(0.6, 0)).toBeCloseTo(0.9, 2);
      expect(info.alphaAt(1, 0)).toBe(0);
      expect(info.alphaAt(1, 0)).toBeLessThan(info.alphaAt(0.8, 0));
      expect(info.alphaAt(0.8, 0)).toBeLessThan(info.alphaAt(0.6, 0));
    }
    // Depende de la transparencia: el mismo tema cambia de color renderizado.
    const rendered = LEVELS.map((level) => renderMenu('cristal-puro', 'theme', 'neutral', level, 0, 'deskWhite')!.normal.join(','));
    expect(new Set(rendered).size).toBe(LEVELS.length);
    for (let step = 1; step < LEVELS.length; step += 1) {
      expect(rendered[step], `paso ${step}`).not.toBe(rendered[step - 1]);
    }

    // Depende del acento: el resaltado y el icono cambian aunque la superficie no se tiña.
    const focuses = new Set<string>();
    const icons = new Set<string>();
    for (const accent of ['green', 'blue', 'purple', 'orange'] as const) {
      const info = menuInfo('cristal-puro', accent, 'neutral');
      focuses.add(info.focusColor.map((v) => v.toFixed(1)).join(','));
      icons.add(info.primaryIcon.map((v) => v.toFixed(1)).join(','));
      expect(info.surface.map((v) => v.toFixed(1)).join(','), `${accent}: sin tinte en la superficie`).toBe(
        crisp.surface.map((v) => v.toFixed(1)).join(','),
      );
    }
    expect(focuses.size).toBeGreaterThan(1);
    expect(icons.size).toBeGreaterThan(1);
    expect(menuInfo('cristal-puro', 'blue', 'neutral').focusColor)
      .not.toEqual(menuInfo('cristal-puro', 'orange', 'neutral').focusColor);
    // El render con foco también cambia con el acento.
    const focusRender = (accent: 'blue' | 'orange'): string =>
      renderMenu('cristal-puro', accent, 'neutral', 0.6, 0, 'deskWhite')!.focus.map((v) => v.toFixed(1)).join(',');
    expect(focusRender('blue')).not.toBe(focusRender('orange'));

    // Depende del tono del cristal (en los temas que lo mezclan en su superficie).
    expect(menuInfo('macos', 'theme', 'wine').surface)
      .not.toEqual(menuInfo('macos', 'theme', 'forest').surface);

    // Depende del estilo de ventana: satin/translucent/arctic cambian opacidad, blur y saturación.
    const alphas = STYLES.map((style) => crisp.alphaAt(0.6, style.offset));
    expect(new Set(alphas.map((value) => value.toFixed(4))).size).toBeGreaterThan(1);
    expect(CSS.styleOffsets.satin).toBe(-0.12);
    expect(CSS.styleOffsets.arctic).toBe(0.12);
    expect(CSS.blurs.satin).toBeGreaterThan(CSS.blurs.base);
    expect(strip(desktop)).toMatch(/\[data-glass='satin'\]:root \{[^}]*--desktop-blur: 26px/);
    expect(strip(desktop)).toMatch(/\[data-glass='arctic'\]:root \{[^}]*--desktop-saturation: 160%/);
    expect(css).toContain("html[data-window-backdrop='desktop'][data-specular='off']");
    expect(css).toContain("html[data-window-backdrop='desktop'][data-glass-extreme='on']");
    for (const theme of DESKTOP_THEMES) {
      const info = menuInfo(theme, 'theme', 'neutral');
      const normals = WHERES.map((where) => renderMenu(theme, 'theme', 'neutral', 0.6, 0, where)!.normal.join(','));
      expect(new Set(normals).size, theme).toBeGreaterThan(1);
    }
  });
});
