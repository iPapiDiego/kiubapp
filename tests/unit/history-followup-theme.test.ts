import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const css = read('src/styles/desktop-glass.css');
const THEMES = ['macos', 'cristal-puro', 'grafito-oscuro', 'oled'] as const;
const ACTIVE = { macos: '#21463d', 'cristal-puro': '#3a3a3a', 'grafito-oscuro': '#30493a', oled: '#1e3b2a' } as const;

function token(source: string, name: string): string {
  const value = source.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

describe('burbujas salientes verdes con contraste AA', () => {
  test('el override de escritorio usa el verde activo y el texto activo', () => {
    expect(css).toMatch(/\.glass-bubble-out\s*\{\s*background-color:\s*var\(--color-active-container,\s*var\(--color-secondary-container\)\)\s*!important/);
    expect(css).toMatch(/\.glass-bubble-out\s*\{\s*background-color:\s*var\(--color-active-container[^}]*color:\s*var\(--color-on-active-container/);
    expect(css).toMatch(/\.glass-bubble-out\s*>\s*span\.self-end\s*>\s*span\s*\{\s*color:\s*var\(--color-on-active-container/);
    expect(css).toMatch(/\.glass-bubble-out\s*:is\(\.msg-meta,\s*\.text-on-secondary-container\)\s*\{\s*color:\s*var\(--color-on-active-container/);
    expect(css).toMatch(/\.glass-bubble-out\s*:is\(\.quote-frame,\s*\.quote-line\)\s*\{\s*color:\s*var\(--color-on-active-container/);
  });
  for (const theme of THEMES) {
    test(`${theme}: texto, hora, cita, enlaces y ticks >= 4.5:1 sobre el verde`, () => {
      const source = read(`src/styles/themes/${theme}.css`);
      const active = token(source, 'active-container');
      const onActive = token(source, 'on-active-container');
      const primary = token(source, 'primary');
      const readTick = token(source, 'read');
      const tick = token(source, 'tick');
      expect(active).toBe(ACTIVE[theme]);
      expect(token(source, 'secondary-container')).not.toBe(active);
      for (const [name, color] of [
        ['texto/hora/cita', onActive],
        ['enlaces/remitente cita', primary],
        ['ticks leídos', readTick],
        ['ticks de envío', tick],
      ] as const) {
        const ratio = contrast(color, active);
        expect(`${name}:${ratio >= 4.5}`).toBe(`${name}:true`);
      }
    });
  }
});
