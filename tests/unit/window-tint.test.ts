import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const themes = ['grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'];
const luminance = (rgb: number[]) => rgb.map((c) => {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const mix = (front: number[], back: number[], alpha: number) => front.map((v, i) => v * alpha + back[i] * (1 - alpha));
const clamp = (v: number) => Math.max(0, Math.min(1, v));
function hexColor(css: string, token: string): number[] {
  const hex = css.match(new RegExp(`--${token}: #([0-9a-f]{6});`))?.[1];
  if (!hex) throw new Error(`Missing ${token}`);
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

// Las fórmulas reflejan desktop-glass.css: escritorio → tinte → panel → velo → brillo.
function layers(transparency: number, block: number) {
  const dense = clamp((0.6 - transparency) / 0.6);
  const fade = clamp((1 - transparency) / 0.4);
  return { dense, tint: 0.15 * dense + 0.45 * fade,
    panel: 0.5 * dense + 0.35 * fade, block: Math.min(0.9, 0.75 * dense + block * fade) };
}

test('el deslizador atenúa todas las capas de forma continua y acotada hasta cero', () => {
  for (const block of [0.1, 0.12, 0.15, 0.3]) {
    let previous = layers(0, block);
    for (let i = 1; i <= 100; i++) {
      const current = layers(i / 100, block);
      for (const key of ['tint', 'panel', 'block'] as const) {
        expect(current[key]).toBeGreaterThanOrEqual(0);
        expect(current[key]).toBeLessThanOrEqual(1);
        expect(current[key]).toBeLessThanOrEqual(previous[key] + 1e-9);
      }
      previous = current;
    }
    expect(layers(1, block).tint).toBe(0);
    expect(layers(1, block).panel).toBe(0);
    expect(layers(1, block).block).toBe(0);
  }
  const css = readFileSync('src/styles/desktop-glass.css', 'utf8');
  for (const part of ['glass-bubble-in', 'glass-bubble-out', 'glass-chip', 'glass-button', 'glass-float', 'glass-field', 'glass-row-active']) expect(css).toContain(part);
  expect(css).toContain('prefers-reduced-transparency: reduce');
});

test('texto e iconos conservan contraste modelado sobre los bloques hasta el valor recomendado', () => {
  const blocks = [0.1, 0.12, 0.15]; // chips/botones/campos; burbujas/cabecera; selección
  for (const theme of themes) {
    const css = readFileSync(`src/styles/themes/${theme}.css`, 'utf8');
    const tint = css.match(/--window-tint-rgb: (\d+) (\d+) (\d+);/);
    if (!tint) throw new Error(`Missing tint in ${theme}`);
    const base = hexColor(css, theme === 'cristal-oscuro' ? 'color-surface-container-low' : 'glass-base');
    const tintColor = tint.slice(1).map(Number);
    for (let step = 0; step <= 60; step++) {
      for (const block of blocks) {
        const opacity = layers(step / 100, block);
        // Hipótesis del modelo: el material deja pasar el 60 % de un escritorio blanco.
        const window = mix(tintColor, [153, 153, 153], opacity.tint);
        const panel = mix(base, window, opacity.panel);
        const veil = mix(base, hexColor(css, 'theme-desktop-veil'), clamp(opacity.dense * 5));
        const surface = mix([255, 255, 255], mix(veil, panel, opacity.block), 0.02);
        // Botones y chips también pueden superponerse a una cabecera o composer.
        const backgrounds = block === 0.12
          ? [surface, mix(veil, surface, layers(step / 100, 0.1).block)] : [surface];
        for (const background of backgrounds) {
          for (const token of ['color-on-surface', 'color-on-surface-variant']) {
            expect((luminance(hexColor(css, token)) + 0.05) / (luminance(background) + 0.05)).toBeGreaterThanOrEqual(4.5);
          }
          for (const token of ['color-outline', 'color-tick', 'color-read']) {
            expect((luminance(hexColor(css, token)) + 0.05) / (luminance(background) + 0.05)).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  }
});
