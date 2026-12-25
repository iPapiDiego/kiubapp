import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { graphicsReport } from '../../src/scripts/linux-graphics';

const css = readFileSync('src/styles/linux.css', 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/@media[^{]*\{/g, '');

describe('Linux: rendimiento y transparencia', () => {
  test('linux.css no puede afectar a macOS: todo selector exige .platform-linux', () => {
    const selectors = [...css.matchAll(/([^{}@]+)\{/g)].flatMap(([, list]) =>
      list!.split(/,(?![^(]*\))/).map((selector) => selector.trim()).filter(Boolean),
    );
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) expect(selector).toContain('.platform-linux');
  });

  test('no enciende ningún desenfoque', () => {
    for (const [, value] of css.matchAll(/backdrop-filter\s*:\s*([^;]+);/g)) {
      expect(value).toBe('none !important');
    }
  });

  test('velo transparente: AA por defecto con un escritorio blanco detrás', () => {
    const dense = Number(css.match(/--linux-veil: max\(var\(--theme-window-veil-o, 82%\), (\d+)%\)/)![1]) / 100;
    const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
    };
    const floorOf = (theme: string): number =>
      Number(
        (css.match(new RegExp(`\\[data-theme='${theme}'\\] \\{\\s*--linux-blur-floor: (\\d+)%`)) ??
          css.match(/\[data-theme\] \{\s*--linux-blur-floor: (\d+)%/))![1],
      ) / 100;
    expect(css).toContain('--linux-veil: min(var(--theme-window-veil-o, 82%), var(--linux-blur-floor))');
    // Cristal puro usa en macOS un velo negro al 45 % y ya acepta perder AA con fondo claro
    // (docs/THEMES.md). En Linux el desenfoque no oscurece: solo se fija el texto principal
    // en lo medido (3,3:1 sobre blanco) para que no empeore.
    for (const theme of ['macos', 'cristal-puro', 'grafito-oscuro', 'oled', 'cristal-oscuro']) {
      const source = readFileSync(`src/styles/themes/${theme}.css`, 'utf8');
      const token = (name: string): string => {
        const value = source.match(new RegExp(`\\s${name}:\\s*([^;]+);`))![1]!.trim();
        return value.startsWith('var(') ? token(value.slice(4, -1)) : value;
      };
      const veil = Number(source.match(/--theme-window-veil-o:\s*(\d+)%/)![1]) / 100;
      const veilColor = theme === 'cristal-puro' ? '#000000' : token('--window-fallback');
      const cases = [
        { alpha: Math.max(veil, dense), color: token('--window-fallback'), min: 4.3 },
        { alpha: Math.min(veil, floorOf(theme)), color: veilColor, min: theme === 'cristal-puro' ? 3.3 : 4.3 },
      ];
      const texts = ['--color-on-surface', '--color-on-surface-variant', '--color-primary'];
      for (const [index, { alpha, color, min }] of cases.entries()) {
        const behind = channels(color).map((v) => v * alpha + 255 * (1 - alpha));
        for (const name of theme === 'cristal-puro' && index === 1 ? texts.slice(0, 1) : texts) {
          const ratio = (luminance(channels(token(name))) + 0.05) / (luminance(behind) + 0.05);
          expect(ratio, `${theme} ${name} ${alpha}`).toBeGreaterThanOrEqual(min);
        }
      }
    }
  });

  test('el informe no incluye rutas ni usuario', () => {
    const report = graphicsReport(
      {
        mode: 'automatic', windowTransparent: true, session: 'Wayland', desktop: 'KDE Plasma',
        accelerated: true, environment: [], nvidia: false, webkitVersion: '2.50.1', appImage: false,
        backend: 'Wayland nativo', blur: true, titlebar: 'system', transparencyAvailable: true,
        transparencyWanted: true, safeMode: false, damage: true, dmabuf: true, fluidWanted: false, fluidActive: false, cpuPainting: false,
        build: 'local',
      },
      '1.1.0',
    );
    expect(report).toContain('Sesión: Wayland');
    expect(report).toContain('Desenfoque del escritorio: sí');
    expect(report).not.toContain('/home/');
  });
});
