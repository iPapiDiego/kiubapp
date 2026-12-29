import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

const DESKTOP_THEMES = ['macos', 'cristal-puro', 'grafito-oscuro', 'oled', 'cristal-oscuro'] as const;

function declarations(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of stripComments(css).matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1]!, match[2]!.replace(/\s+/g, ' ').trim());
  }
  return map;
}

/** Solo el bloque base `html[data-theme="<id>"] { … }` (sin overrides por componente). */
function rootDeclarations(id: string): Map<string, string> {
  const css = stripComments(read(`src/styles/themes/${id}.css`));
  const start = css.indexOf(`html[data-theme="${id}"]`);
  const end = css.indexOf('}', start);
  return declarations(css.slice(start, end));
}

function resolved(map: Map<string, string>, name: string): string {
  let value = map.get(name) ?? '';
  let guard = 0;
  while (value.startsWith('var(') && guard < 5) {
    value = map.get(value.slice(4, -1).trim()) ?? '';
    guard += 1;
  }
  return value;
}

function rgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Color no hexadecimal: ${hex}`);
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const channels = rgb(hex)
    .map((channel) => channel / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

describe('C4 y estabilidad de Claro y Oscuro', () => {
  test('light.css y dark.css conservan exactamente sus tokens actuales', () => {
    const expected: Record<string, string> = {
      light: '441ec70c425fcdb0ecc2a3391c4566aec7fab7930cff8d668e5044e2983f65fa',
      dark: 'c5d28dc6ecd8d34d834a828edda8b521cf2badb244d80ce75167622de0b4fc11',
    };
    for (const id of ['light', 'dark'] as const) {
      const entries = [...declarations(read(`src/styles/themes/${id}.css`)).entries()].sort(([a], [b]) =>
        a.localeCompare(b),
      );
      const digest = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
      expect(digest, `${id}.css cambió; Claro y Oscuro deben verse idénticos`).toBe(expected[id]);
    }
  });

  test('ningún text-shadow distinto de none en los cinco temas ni en desktop-glass.css', () => {
    const files = [
      ...DESKTOP_THEMES.map((id) => `src/styles/themes/${id}.css`),
      'src/styles/desktop-glass.css',
    ];
    for (const path of files) {
      for (const [, value] of stripComments(read(path)).matchAll(/text-shadow\s*:\s*([^;}]+)/g)) {
        expect(value.replace('!important', '').trim(), path).toBe('none');
      }
    }
  });

  test('texto >= 4,5:1 e iconos/contornos >= 3:1 sobre las superficies opacas de los cinco temas', () => {
    for (const theme of DESKTOP_THEMES) {
      const map = rootDeclarations(theme);
      const color = (name: string): string => resolved(map, `--color-${name}`);
      const active = map.has('--color-active-container')
        ? color('active-container')
        : color('secondary-container');
      const onActive = map.has('--color-on-active-container')
        ? color('on-active-container')
        : color('on-secondary-container');
      const textSurfaces = [color('background'), color('surface-container-high')];
      for (const surface of textSurfaces) {
        for (const token of ['on-surface', 'on-surface-variant', 'primary']) {
          expect(contrast(color(token), surface), `${theme}: ${token} sobre ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(color('outline'), surface), `${theme}: outline sobre ${surface}`).toBeGreaterThanOrEqual(3);
        for (const token of ['read', 'tick']) {
          expect(contrast(color(token), surface), `${theme}: ${token} sobre ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(onActive, active), `${theme}: on-active sobre active`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color('primary'), active), `${theme}: primary sobre active`).toBeGreaterThanOrEqual(4.5);
      for (const token of ['read', 'tick']) {
        expect(contrast(color(token), active), `${theme}: ${token} sobre active`).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(color('on-secondary-container'), color('secondary-container')),
        `${theme}: on-secondary-container sobre secondary-container`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
