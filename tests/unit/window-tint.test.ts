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
function layers(transparency: number, block: number, pure = false) {
  const dense = clamp((0.6 - transparency) / 0.6);
  const fade = clamp((1 - transparency) / 0.4);
  return { dense, tint: 0.15 * dense + (pure ? 0.16 : 0.45) * fade,
    panel: 0.5 * dense + (pure ? 0.3 : 0.35) * fade, block: Math.min(0.9, 0.75 * dense + block * fade) };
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

test('los estilos modifican el velo sobre el deslizador sin alterar su valor', () => {
  const css = readFileSync('src/styles/desktop-glass.css', 'utf8');
  expect(css).toContain('--desktop-style-offset: -0.12');
  expect(css).toContain('--desktop-style-offset: 0.12');
  expect(css).toContain('--desktop-blur: 26px');
  expect(css).toContain('--desktop-saturation: 160%');
  for (const theme of themes) {
    const pure = theme === 'cristal-puro';
    const value = pure ? 0.8 : 0.6;
    const opacities = [-0.12, 0, 0.12].map((offset) => {
      const { panel, tint } = layers(clamp(value + offset), 0.12, pure);
      return 1 - (1 - panel) * (1 - tint);
    });
    expect(opacities[0]).toBeGreaterThan(opacities[1]);
    expect(opacities[1]).toBeGreaterThan(opacities[2]);
  }
});

test('el contraste modelado registra la excepción con halo en valores transparentes', () => {
  const cssRecipe = readFileSync('src/styles/desktop-glass.css', 'utf8');
  expect(cssRecipe).toContain('text-shadow:');
  for (const theme of themes) {
    const css = readFileSync(`src/styles/themes/${theme}.css`, 'utf8');
    const tint = css.match(/--window-tint-rgb: (\d+) (\d+) (\d+);/);
    if (!tint) throw new Error(`Missing tint in ${theme}`);
    const pure = theme === 'cristal-puro';
    const base = hexColor(css, theme === 'cristal-oscuro' ? 'color-surface-container-low' : 'glass-base');
    const originalTint = tint.slice(1).map(Number);
    for (const [style, offset] of [['satin', -0.12], ['translucent', 0], ['arctic', 0.12]] as const) {
      let minimum = Infinity;
      for (let step = 0; step <= (pure ? 80 : 60); step++) {
        const effective = clamp(step / 100 + offset);
        for (const block of [0.1, 0.12, 0.15]) {
          const opacity = layers(effective, block, pure);
          const tintColor = style === 'arctic' ? mix(originalTint, [255, 255, 255], 0.75) : originalTint;
          // El panel y el tinte ahora están en la ventana: tinte sobre panel.
          const window = mix(tintColor, mix(base, [153, 153, 153], opacity.panel), opacity.tint);
          const veil = mix(base, hexColor(css, 'theme-desktop-veil'), clamp(opacity.dense * 5));
          const surface = mix([255, 255, 255], mix(veil, window, opacity.block), 0.02);
          const backgrounds = block === 0.12 ? [surface, mix(veil, surface, layers(effective, 0.1, pure).block)] : [surface];
          for (const background of backgrounds) {
            for (const token of ['color-on-surface', 'color-on-surface-variant']) {
              minimum = Math.min(minimum, (luminance(hexColor(css, token)) + 0.05) / (luminance(background) + 0.05));
            }
          }
        }
      }
      // El halo ayuda visualmente pero no se contabiliza como contraste WCAG.
      if (!pure && style !== 'arctic') expect(minimum).toBeGreaterThanOrEqual(4.5);
      else expect(minimum).toBeGreaterThan(2.5);
    }
  }
});

test('las cabeceras y barras usan el cristal de escritorio y el velo sigue al deslizador', () => {
  const desktop = readFileSync('src/styles/desktop-glass.css', 'utf8');
  const global = readFileSync('src/styles/global.css', 'utf8');
  const bars = desktop.slice(desktop.indexOf('Cabeceras y superficies'), desktop.indexOf('Los botones de acción'));
  expect(bars).toContain('.glass-bar');
  expect(bars).toContain('.glass-tint');
  expect(bars).toContain('--desktop-veil-o');
  expect(bars).toContain('background-color: color-mix(in srgb, var(--desktop-veil-color) var(--desktop-veil-o), transparent)');
  expect(bars).not.toContain('--color-surface-container');
  expect(desktop).toContain('prefers-reduced-transparency: reduce');
  expect(desktop.slice(desktop.indexOf('prefers-reduced-transparency: reduce'))).toContain('.glass-bar');
  expect(desktop).toContain('.glass-bar) {\n  text-shadow');
  expect(global).toContain('.glass-bar {');
  expect(global).toContain('.glass-tint {');
  for (const file of [
    'src/components/whatsapp/SettingsPanel.astro',
    'src/components/whatsapp/calls/CallDetail.svelte',
    'src/components/whatsapp/status/StatusViewer.svelte',
    'src/components/whatsapp/gallery/GalleryMediaPanel.svelte',
    'src/components/whatsapp/starred/StarredView.svelte',
    'src/components/whatsapp/profile/ProfileInfo.svelte',
    'src/components/whatsapp/communities/CommunitiesView.svelte',
  ]) {
    const source = readFileSync(file, 'utf8');
    expect(source).toContain('glass-bar');
    expect(source).not.toMatch(/bg-surface-container-lowest\/55[\s\S]{0,120}backdrop-blur-xl/);
  }
  // A 100 el velo de todos los bloques es 0; Satinado/Ártico no cambian el deslizador.
  for (const block of [0.1, 0.12, 0.15]) {
    expect(layers(1, block).block).toBe(0);
    expect(layers(0, block).block).toBeGreaterThan(layers(0.6, block).block);
  }
});

test('Transparencia extrema: apagada por defecto, solo escritorio y atenúa bordes/brillo/sombras', () => {
  const global = readFileSync('src/styles/global.css', 'utf8');
  const prefs = readFileSync('src/scripts/glass-preferences.ts', 'utf8');
  const init = readFileSync('public/theme-init.js', 'utf8');
  expect(prefs).toContain('parseGlassExtreme');
  expect(prefs).toContain('GLASS_EXTREME_KEY');
  expect(prefs).toContain("value === 'on'");
  expect(init).toContain("data-glass-extreme");
  expect(global).toContain("html[data-window-backdrop='desktop'][data-glass-extreme='on']");
  expect(global).toContain('--desktop-extreme: clamp(0, calc((var(--glass-transparency, 0.6) - 0.6) / 0.4), 1)');
  expect(global).toContain('opacity: calc(1 - var(--desktop-extreme))');
  // A 100 % el factor es 1 (reducción máxima) y a 60 % es 0 (no altera el aspecto normal).
  const extreme = (t: number) => Math.max(0, Math.min(1, (t - 0.6) / 0.4));
  expect(extreme(0.6)).toBe(0);
  expect(extreme(1)).toBe(1);
  expect(0.22 - 0.19 * extreme(1)).toBeCloseTo(0.03, 5);
  expect(0.22 - 0.19 * extreme(0)).toBeCloseTo(0.22, 5);
});
