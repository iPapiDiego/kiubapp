import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const css = read('src/styles/desktop-glass.css');
const themes = ['macos', 'grafito-oscuro', 'cristal-puro', 'cristal-oscuro', 'oled'];

function token(source: string, name: string): string {
  const value = source.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
function incomingColor(source: string): string {
  const value = source.match(/--theme-glass-bubble-in-c:\s*(#[0-9a-f]{6})/i)?.[1];
  if (!value) throw new Error('Missing incoming bubble color');
  return value;
}
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a: string, b: string): number {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

describe('contraste de burbujas de escritorio', () => {
  test('superficies opacas independientes de la transparencia y metadatos semánticos', () => {
    expect(css).toMatch(/background-color:\s*var\(--theme-glass-bubble-in-c\)\s*!important/);
    expect(css).toMatch(/\.glass-bubble-out\s*\{\s*background-color:\s*var\(--color-active-container,\s*var\(--color-secondary-container\)\)\s*!important/);
    expect(css).toMatch(/\.text-read\s*\{\s*color:\s*var\(--color-read\)\s*!important/);
    expect(css).toMatch(/\.text-tick\s*\{\s*color:\s*var\(--color-tick\)\s*!important/);
    // read/tick son de cada tema: el material de escritorio no los redefine.
    expect(css).not.toContain('--color-read:');
    expect(css).not.toContain('--color-tick:');
    expect(css).toMatch(/\.rail-item\.glass-button\[aria-current='page'\]\s*\{\s*background-color:\s*var\(--color-primary\)\s*!important/);
  });
  for (const theme of themes) {
    test(`${theme}: entrada y salida distintas, texto y ticks AA`, () => {
      const source = read(`src/styles/themes/${theme}.css`);
      if (theme === 'cristal-puro') {
        // Cristal blanco 10/15 % sobre velo negro 45 % y el fondo tras el material.
        // Diego acepta que Cristal puro se lea peor con fondos de pantalla muy claros:
        // 4,5:1 con fondo oscuro (#1a1d30 antes del velo); con fondo blanco (× 0,6 del
        // material nativo), el valor medido al aceptarlo para que no empeore.
        const glassOn = (wallpaper: number[]) => (alpha: number) => `#${wallpaper
          .map((c) => Math.round(255 * alpha + c * 0.55 * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
        const white = glassOn([153, 153, 153]);
        const dark = glassOn([0x1a, 0x1d, 0x30]);
        expect(token(source, 'read')).not.toBe(token(source, 'tick'));
        for (const [name, floor] of [['on-surface', 5.8], ['primary', 2.4]] as const) {
          expect(contrast(token(source, name), white(0.1)), `${name} en entrada`).toBeGreaterThanOrEqual(floor);
          expect(contrast(token(source, name), dark(0.1)), `${name} en entrada, fondo oscuro`).toBeGreaterThanOrEqual(4.5);
        }
        for (const [name, floor] of [['on-active-container', 5.0], ['primary', 2.1], ['tick', 3.6], ['read', 2.1]] as const) {
          expect(contrast(token(source, name), white(0.15)), `${name} en salida`).toBeGreaterThanOrEqual(floor);
          expect(contrast(token(source, name), dark(0.15)), `${name} en salida, fondo oscuro`).toBeGreaterThanOrEqual(4.5);
        }
        return;
      }
      const incoming = incomingColor(source);
      // La burbuja propia real: active-container con su texto, ticks y leído.
      const outgoing = token(source, 'active-container');
      expect(incoming).not.toBe(outgoing);
      expect(token(source, 'read')).not.toBe(token(source, 'tick'));
      for (const name of ['on-surface', 'primary']) {
        expect(contrast(token(source, name), incoming), `${name} en entrada`).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ['on-active-container', 'primary', 'tick', 'read']) {
        expect(contrast(token(source, name), outgoing), `${name} en salida`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
