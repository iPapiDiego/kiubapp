/**
 * Menús de escritorio: superficie de la burbuja recibida sobre un relleno de
 * lectura, y filtro solo de desenfoque (en WKWebView brightness, saturate y
 * contrast ensucian de gris la ventana transparente).
 */
import { describe, expect, test } from 'bun:test';
import {
  DESKTOP_THEMES, contrast, menuInfo, mix, over, readRepo, stripComments, themeCss,
  type Rgb, type Theme,
} from '../fixtures/menu-glass-model';

const css = stripComments(readRepo('src/styles/glass-menu.css'));
const block = css.slice(css.indexOf("html[data-window-backdrop='desktop']:not(.platform-linux)"));
/** Token de la burbuja recibida, en el bloque del tema o en el de escritorio. */
function bubbleToken(theme: Theme, name: string): string | undefined {
  return themeCss(theme).match(new RegExp(`--theme-glass-bubble-in-${name}:\\s*([^;]+);`))?.[1];
}
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** Relleno (%) de glass-menu.css a una Transparencia dada. */
function fill(transparency: number): number {
  const dense = Math.max(0, Math.min(1, (0.6 - transparency) / 0.6));
  const fade = Math.max(0, Math.min(1, (1 - transparency) / 0.4));
  return (12 + fade * 13 + dense * 70) / 100;
}

/** Burbuja recibida del tema compuesta sobre el relleno y lo que haya detrás. */
function surface(theme: Theme, transparency: number, behind: Rgb): Rgb {
  const filled = over(BLACK, fill(transparency), behind);
  const bubble = bubbleToken(theme, 'c')!;
  if (bubble.startsWith('#')) {
    return [1, 3, 5].map((i) => parseInt(bubble.slice(i, i + 2), 16)) as Rgb;
  }
  expect(bubble).toBe('var(--cp-10)');
  const dense = Math.max(0, Math.min(1, (0.6 - transparency) / 0.6)) * 0.75;
  const white = 0.1 * (1 - dense);
  return filled.map((channel) => 255 * white + (1 - dense - white) * channel) as Rgb;
}

describe('menús de escritorio', () => {
  test('el filtro es solo desenfoque de 24 px o más, sin brightness, saturate ni contrast', () => {
    const filters = [...block.matchAll(/--glass-menu-filter:\s*([^;]+);/g)].map((match) => match[1]!);
    // El segundo valor es el de sin transparencia / alto contraste.
    expect(filters).toEqual(['blur(max(24px, var(--desktop-blur, 24px)))', 'none']);
    expect(block).not.toMatch(/brightness|saturate|contrast\(/);
  });

  test('la superficie, el borde y la sombra son los de la burbuja recibida', () => {
    expect(block).toContain('--glass-menu-bubble: var(--theme-glass-bubble-in-c, var(--glass-base));');
    expect(block).toContain('linear-gradient(var(--glass-menu-bubble), var(--glass-menu-bubble))');
    for (const theme of DESKTOP_THEMES) {
      for (const token of ['c', 'border', 'shadow']) {
        expect(bubbleToken(theme, token), `${theme} ${token}`).toBeDefined();
      }
    }
  });

  test('el relleno baja siempre: 95 % a 0, 25 % a 60, 12 % a 100, sin subir sobre fotos', () => {
    expect(block).toContain('calc(12% + var(--desktop-fade) * 13% + var(--desktop-dense) * 70%)');
    expect([fill(0), fill(0.6), fill(1)].map((value) => Math.round(value * 100))).toEqual([95, 25, 12]);
    for (let step = 1; step <= 10; step += 1) expect(fill(step / 10)).toBeLessThan(fill((step - 1) / 10));
    expect(block).not.toContain('over-media');
  });

  test('AA sobre escritorio oscuro y medio, texto de chat desenfocado', () => {
    const chatBlur = mix(WHITE, BLACK, 0.3);
    for (const theme of DESKTOP_THEMES) {
      const info = menuInfo(theme, 'theme', 'neutral');
      for (const level of [0, 0.6, 1]) {
        const cases: [string, Rgb][] = [
          ['oscuro', surface(theme, level, BLACK)],
          ['medio', surface(theme, level, [112, 112, 112])],
          ['texto de chat', surface(theme, level, chatBlur)],
        ];
        for (const [name, color] of cases) {
          for (const ink of [info.text, info.muted, info.error]) {
            expect(contrast(ink, color), `${theme}/t${level}/${name}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });
});
