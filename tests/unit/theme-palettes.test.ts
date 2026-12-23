import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { getTheme } from '../../src/scripts/themes';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
/** CSS sin comentarios: un color citado en un comentario no pinta nada. */
const css = (path: string): string => read(path).replace(/\/\*[\s\S]*?\*\//g, '');
const THEMES = ['macos', 'cristal-puro', 'grafito-oscuro', 'oled', 'cristal-oscuro'] as const;
const FILES = [...THEMES.map((id) => `src/styles/themes/${id}.css`), 'src/styles/desktop-glass.css'];

function value(source: string, name: string): string {
  const found = source.match(new RegExp(`(?<![\\w-])--${name}:\\s*([^;]+);`))?.[1];
  if (!found) throw new Error(`Missing --${name}`);
  return found.trim();
}
function rgb(hex: string): number[] {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Not a hex color: ${hex}`);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
function luminance(color: number[]): number {
  const [r, g, b] = color.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: number[], b: number[]): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

describe('paletas de los cinco temas de escritorio', () => {
  for (const id of THEMES) {
    const source = css(`src/styles/themes/${id}.css`);
    const color = (name: string) => rgb(value(source, `color-${name}`));
    const veil = parseFloat(value(source, 'theme-window-veil-o')) / 100;
    const backdrop = rgb(value(source, 'window-fallback')).map((c) => c * veil + 255 * (1 - veil));
    // Cristal puro: material nativo (blanco × 0,6) → velo negro → cristal blanco.
    const glassOn = (wallpaper: number[]) => (alpha: number) =>
      wallpaper.map((c) => 255 * alpha + c * (1 - veil) * (1 - alpha));
    const white = glassOn(Array<number>(3).fill(255 * 0.6));
    const dark = glassOn(rgb('#1a1d30'));
    const glass = id === 'cristal-puro';
    const surfaces: [string, number[], string[]][] = [
      ['velo ante blanco', glass ? white(0) : backdrop, ['on-surface', 'on-surface-variant', 'primary']],
      ['bubble-in', glass ? white(0.1) : rgb(value(source, 'theme-glass-bubble-in-c')), ['on-surface', 'on-surface-variant', 'primary']],
      ['active-container', glass ? white(0.15) : color('active-container'), ['on-surface', 'on-active-container', 'primary']],
    ];

    // Cristal puro: Diego acepta que se lea peor con fondos de pantalla muy claros.
    // Se exige 4,5:1 con fondo oscuro (#1a1d30 antes del velo); con fondo blanco,
    // el valor medido al aceptarlo (redondeado abajo) para que no empeore.
    const whiteFloors: Record<string, Record<string, number>> = {
      'velo ante blanco': { 'on-surface': 7.5, 'on-surface-variant': 4.7, primary: 3.1 },
      'bubble-in': { 'on-surface': 5.8, 'on-surface-variant': 3.6, primary: 2.4 },
      'active-container': { 'on-surface': 5.1, 'on-active-container': 5.1, primary: 2.1 },
    };

    test(`${id}: texto sobre sus superficies (${glass ? 'oscuro >= 4,5:1; blanco sin empeorar' : '>= 4,5:1'})`, () => {
      for (const [surface, background, tokens] of surfaces) {
        for (const name of tokens) {
          const minimum = glass ? whiteFloors[surface][name] : 4.5;
          expect(contrast(color(name), background), `${name} sobre ${surface}`).toBeGreaterThanOrEqual(minimum);
        }
      }
      if (!glass) return;
      for (const [index, alpha] of [0, 0.1, 0.15].entries()) {
        const [surface, , tokens] = surfaces[index];
        for (const name of tokens) {
          expect(contrast(color(name), dark(alpha)), `${name} sobre ${surface}, fondo oscuro`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    test(`${id}: las muestras de la tarjeta coinciden con los tokens`, () => {
      const tokens = ['background', 'primary', 'active-container', 'on-surface'];
      expect(getTheme(id)?.swatches).toEqual(tokens.map((name) => value(source, `color-${name}`)));
    });
  }

  test('ningún text-shadow distinto de none', () => {
    for (const path of FILES) {
      for (const [, shadow] of css(path).matchAll(/text-shadow\s*:\s*([^;}]+)/g)) {
        expect(shadow.replace('!important', '').trim(), path).toBe('none');
      }
    }
  });

  test('ningún blanco puro como color de texto', () => {
    const white = /^(?:#fff(?:fff)?|white|rgb\(\s*255[ ,]+255[ ,]+255\s*\))(?:\s*!important)?$/i;
    // Cristal puro usa #ffffff como texto, igual que su mockup.
    for (const path of FILES.filter((file) => !file.endsWith('cristal-puro.css'))) {
      for (const [, property, declared] of css(path).matchAll(/(?<![\w-])(color|--color-on-[\w-]+|--color-(?:read|tick|primary))\s*:\s*([^;}]+)/g)) {
        expect(white.test(declared.trim()), `${path} ${property}: ${declared}`).toBe(false);
      }
    }
  });

  test('las muestras de Ajustes no usan el atributo style (la CSP lo bloquea)', () => {
    const appearance = read('src/components/whatsapp/settings/SettingsAppearance.astro');
    const samples = [...appearance.matchAll(/<svg\s[^>]*data-theme-swatch[\s\S]*?<\/svg>/g)].map((m) => m[0]);
    expect(samples.length).toBe(2);
    for (const sample of samples) {
      expect(sample).toContain('fill={');
      expect(sample).not.toMatch(/\sstyle[=:{]/);
    }
  });
});
