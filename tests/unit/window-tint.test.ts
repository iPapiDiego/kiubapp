import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const themes = ['grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'];
const luminance = (rgb: number[]) => rgb.map((c) => {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);

function hexColor(css: string, token: string): number[] {
  const hex = css.match(new RegExp(`--${token}: #([0-9a-f]{6});`))?.[1];
  if (!hex) throw new Error(`Missing ${token}`);
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

test('cada tema de escritorio conserva desenfoque y contraste base sobre fondos claros, oscuros y saturados', () => {
  for (const theme of themes) {
    const css = readFileSync(`src/styles/themes/${theme}.css`, 'utf8');
    expect(css).toMatch(/--window-material: (under-window|sidebar|hud|popover|menu|under-page|sheet|titlebar);/);
    const tint = css.match(/--window-tint: rgb\((\d+) (\d+) (\d+) \/ (\d+)%\);/);
    expect(tint).not.toBeNull();
    if (!tint) throw new Error(`Missing tint in ${theme}`);
    const alpha = Number(tint[4]) / 100;
    for (const desktop of [[255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 0, 255], [0, 255, 0]]) {
      const background = tint.slice(1, 4).map((value, index) => Number(value) * alpha + desktop[index] * (1 - alpha));
      for (const token of ['color-on-surface', 'color-on-surface-variant']) {
        const contrast = (luminance(hexColor(css, token)) + 0.05) / (luminance(background) + 0.05);
        expect(contrast).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});
