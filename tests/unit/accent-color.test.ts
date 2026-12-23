import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ACCENTS, GLASS_TONES, nextRadioIndex, parseAccent, parseGlassTone } from '../../src/scripts/accent-color';

const css = readFileSync('src/styles/accent.css', 'utf8');
const init = readFileSync('public/theme-init.js', 'utf8');

function palette(id: string): Record<string, string> {
  const block = css.match(new RegExp(`html\\[data-accent='${id}'\\] \\{([^}]*)\\}`))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--accent-([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('color de acento', () => {
  test('lista cerrada: lo desconocido vuelve al original', () => {
    expect(parseAccent('blue')).toBe('blue');
    expect(parseAccent('red')).toBe('theme');
    expect(parseAccent(null)).toBe('theme');
    expect(parseGlassTone('wine')).toBe('wine');
    expect(parseGlassTone('x')).toBe('neutral');
  });

  test('cada acento da texto legible (>= 4.5:1) en claro y oscuro', () => {
    for (const { id } of ACCENTS) {
      if (id === 'theme') continue;
      const p = palette(id);
      const pairs: [string, string][] = [
        ['#ffffff', p.strong!], [p.strong!, p.soft!], [p['on-soft']!, p.soft!],
        [p['on-bright']!, p.bright!], [p['on-deep']!, p.deep!], [p.bright!, p.deep!],
      ];
      for (const [fg, bg] of pairs) expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('theme-init.js conoce las mismas opciones y no toca avisos ni leídos', () => {
    for (const { id } of ACCENTS) if (id !== 'theme') expect(init).toContain(`'${id}'`);
    for (const { id } of GLASS_TONES) if (id !== 'neutral') expect(init).toContain(`'${id}'`);
    expect(css).not.toContain('--color-error');
    expect(css).not.toContain('--color-tick:');
  });

  test('en Cristal puro la selección no toma el acento', () => {
    expect(css).not.toMatch(/cristal-puro[^{]*\.glass-row-active/);
    expect(css).not.toMatch(/\[data-theme='cristal-puro'\]\)[^{]*\{\s*--theme-glass-row-c/);
    const neutral = css.match(/html\[data-accent\]\[data-theme='cristal-puro'\]:root:root:root \{([^}]*)\}/)?.[1];
    expect(neutral).toContain('--color-active-container: #3a3a3a;');
  });

  test('flechas, Inicio y Fin dentro del grupo', () => {
    expect(nextRadioIndex('ArrowRight', 6, 7)).toBe(0);
    expect(nextRadioIndex('ArrowLeft', 0, 7)).toBe(6);
    expect(nextRadioIndex('End', 0, 7)).toBe(6);
    expect(nextRadioIndex('a', 0, 7)).toBeNull();
  });
});
