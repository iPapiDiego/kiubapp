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
    // Supuesto de diseño, no medición: el material deja pasar el 60 % del
    // escritorio por defecto; en el extremo transparente se prueba paso total.
    for (const [factor, materialPass, minimum] of [[1, 0.6, 4.5], [0.85, 1, 3]] as const) {
      const alpha = Number(tint[4]) / 100 * factor;
      for (const desktop of [[255, 255, 255], [0, 0, 0], [255, 0, 0], [0, 0, 255], [0, 255, 0]]) {
        const window = tint.slice(1, 4).map((value, index) => Number(value) * alpha + desktop[index] * materialPass * (1 - alpha));
        for (const panel of ['rail', 'panel', 'main', 'bubble-in', 'bubble-out']) {
          const color = hexColor(css, `theme-glass-${panel}-c`);
          const opacity = Number(css.match(new RegExp(`--theme-glass-${panel}-o: (\\d+)%`))?.[1]) / 100 * factor;
          expect(Number.isFinite(opacity)).toBe(true);
          const background = color.map((value, index) => value * opacity + window[index] * (1 - opacity));
          const tokens = panel === 'bubble-out'
            ? ['color-on-surface', 'color-on-surface-variant', 'color-on-secondary-container']
            : ['color-on-surface', 'color-on-surface-variant'];
          for (const token of tokens) {
            const contrast = (luminance(hexColor(css, token)) + 0.05) / (luminance(background) + 0.05);
            expect(contrast).toBeGreaterThanOrEqual(minimum);
          }
          for (const token of ['color-outline', 'color-tick', 'color-read']) {
            const contrast = (luminance(hexColor(css, token)) + 0.05) / (luminance(background) + 0.05);
            expect(contrast).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  }
});
