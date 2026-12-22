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
interface LayerOpacity {
  tint: number;
  panel: number;
  block: number;
  fade: number;
}
/** `--theme-window-veil-o` del tema, leído de su CSS. */
function windowVeil(theme: string): number {
  const value = readFileSync(`src/styles/themes/${theme}.css`, 'utf8').match(/--theme-window-veil-o: (\d+)%;/)?.[1];
  if (!value) throw new Error(`Missing veil in ${theme}`);
  return Number(value) / 100;
}
function layers(transparency: number, block: number, veil = 0.82): LayerOpacity {
  const dense = clamp((0.6 - transparency) / 0.6);
  const fade = clamp((1 - transparency) / 0.4);
  return { tint: 0, fade,
    panel: clamp(veil * fade + (1 - veil) * dense), block: Math.min(0.9, 0.75 * dense + block * fade) };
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
    const veil = windowVeil(theme);
    const states = [-0.12, 0, 0.12].map((offset) => layers(clamp(0.6 + offset), 0.12, veil));
    const opacities = states.map(({ panel, tint }) => 1 - (1 - panel) * (1 - tint));
    expect(opacities[0]).toBeGreaterThan(opacities[1]);
    expect(opacities[1]).toBeGreaterThan(opacities[2]);
  }
});

test('el contraste modelado con el velo del tema cumple el umbral sin halo', () => {
  const cssRecipe = readFileSync('src/styles/desktop-glass.css', 'utf8');
  expect(cssRecipe).toContain('text-shadow: none;');
  expect(cssRecipe).toContain('var(--window-veil-color, var(--window-fallback, #0f1510)) var(--desktop-panel-o)');
  for (const theme of themes) {
    const css = readFileSync(`src/styles/themes/${theme}.css`, 'utf8');
    const veil = windowVeil(theme);
    const fallback = hexColor(css, 'window-fallback');
    const base = hexColor(css, 'glass-base');
    for (const [style, offset] of [['satin', -0.12], ['translucent', 0], ['arctic', 0.12]] as const) {
      let minimum = Infinity;
      let darkMinimum = Infinity;
      for (let step = 0; step <= 60; step++) {
        const effective = clamp(step / 100 + offset);
        for (const block of [0.1, 0.12, 0.15]) {
          if (theme === 'cristal-puro') {
            // Fondo tras el material → velo negro → bloque blanco (blanco 10/15 %,
            // mezclado con negro hacia transparencia 0). Blanco llega como × 0,6;
            // el fondo oscuro es #1a1d30 antes del velo.
            const dense = 0.75 * clamp((0.6 - effective) / 0.6);
            const alpha = block >= 0.12 ? 0.15 : 0.1;
            const surfaceOn = (wallpaper: number[]) => {
              const behind = mix([0, 0, 0], wallpaper, layers(effective, block, veil).panel);
              return mix([0, 0, 0], mix([255, 255, 255], behind, alpha), dense);
            };
            const white = surfaceOn([153, 153, 153]);
            const dark = surfaceOn([0x1a, 0x1d, 0x30]);
            for (const token of ['color-on-surface', 'color-on-surface-variant']) {
              const text = luminance(hexColor(css, token)) + 0.05;
              minimum = Math.min(minimum, text / (luminance(white) + 0.05));
              darkMinimum = Math.min(darkMinimum, text / (luminance(dark) + 0.05));
            }
            continue;
          }
          // Escritorio blanco → velo de ventana → velo del bloque → brillo.
          const window = mix(fallback, [255, 255, 255], layers(effective, block, veil).panel);
          const surface = mix([255, 255, 255], mix(base, window, layers(effective, block, veil).block), 0.02);
          for (const token of ['color-on-surface', 'color-on-surface-variant']) {
            minimum = Math.min(minimum, (luminance(hexColor(css, token)) + 0.05) / (luminance(surface) + 0.05));
          }
        }
      }
      if (theme === 'cristal-puro') {
        // Diego acepta que se lea peor con fondos de pantalla muy claros: 4,5:1 con
        // fondo oscuro; con blanco, el mínimo medido al aceptarlo para no empeorar.
        expect(darkMinimum, style).toBeGreaterThanOrEqual(4.5);
        expect(minimum, style).toBeGreaterThanOrEqual({ satin: 4.9, translucent: 3.1, arctic: 2.4 }[style]);
      } else if (style !== 'arctic') expect(minimum).toBeGreaterThanOrEqual(4.5);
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

test('los contenedores de escritorio no añaden fondos ni efectos sobre la ventana', () => {
  const target = /(?:\.glass-(?:rail|panel|main)|\.macos-glass|#shell-content(?:-area)?|#chats-view|#conversation-slot)(?![\w-])/;
  for (const path of ['src/styles/desktop-glass.css', 'src/styles/global.css', ...themes.map((theme) => `src/styles/themes/${theme}.css`)]) {
    const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!selector.includes('data-window-backdrop') || !selector.includes('desktop') || !target.test(selector) || /::(?:before|after)/.test(selector)) continue;
      // Excepción acotada por orden de Diego (fidelidad al mockup): solo los
      // temas cuyo mockup rellena rail/lista pueden declarar fondo
      // (background*) en reglas que mencionen .glass-rail/.glass-panel,
      // incluidos los controles dentro de ellos que aproximan el compuesto del
      // mockup. Son los cinco temas de escritorio con mockup propio; el resto
      // de contenedores (.glass-main, .macos-glass, #shell-content…) y los
      // efectos (box-shadow, backdrop-filter) siguen exigiéndose transparent/none.
      const railListFilled = ['grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'].some((theme) => selector.includes(`data-theme='${theme}'`)) && /\.glass-(?:rail|panel)(?![\w-])/.test(selector);
      for (const [, property, value] of declarations.matchAll(/(?:^|;)\s*(background(?:-color|-image)?|box-shadow|(?:-webkit-)?backdrop-filter)\s*:\s*([^;]+)/g)) {
        if (railListFilled && property.startsWith('background')) continue;
        expect(['transparent', 'none']).toContain(value.trim());
      }
    }
  }
  const desktop = readFileSync('src/styles/desktop-glass.css', 'utf8');
  const surfaces = desktop.slice(desktop.indexOf('Las vistas no acumulan capas'), desktop.indexOf("html[data-window-backdrop='desktop']:root :is(.glass-float"));
  for (const name of ['.glass-rail', '.glass-panel', '.glass-main', '.macos-glass', '#shell-content', '#shell-content-area', '#chats-view', '#conversation-slot']) expect(surfaces).toContain(name);
  expect(surfaces).toContain('background: transparent;');
  expect(surfaces).toContain('content: none;');
  expect(readFileSync('src/layouts/AppShell.astro', 'utf8')).toContain(":not([data-window-backdrop='desktop']) .macos-glass");
});

test('todos los estilos alcanzan transparencia total de fondo al 100 %', () => {
  const effective = (value: number, offset: number) => clamp(value + offset * clamp((1 - value) / 0.4));
  for (const offset of [-0.12, 0, 0.12]) {
    expect(effective(1, offset)).toBe(1);
    expect(layers(effective(1, offset), 0.12).panel).toBe(0);
    expect(layers(effective(1, offset), 0.12).tint).toBe(0);
  }
  const desktop = readFileSync('src/styles/desktop-glass.css', 'utf8');
  expect(desktop).toContain('var(--desktop-style-offset) * clamp(0, calc((1 - var(--glass-transparency)) / 0.4), 1)');
  expect(desktop).toContain('backdrop-filter: blur(20px)');
});

test('curva del fondo y contraste del menú sobre blanco directo', () => {
  const css = readFileSync('src/styles/desktop-glass.css', 'utf8');
  expect(css).toContain('calc(var(--theme-window-veil-o, 82%) * var(--desktop-fade) + (100% - var(--theme-window-veil-o, 82%)) * var(--desktop-dense))');
  expect(css).toContain('var(--theme-glass-menu-c, var(--window-fallback, #0f1510)) 92%, transparent)');
  expect(css).toContain('backdrop-filter: blur(20px)');
  for (const [value, expected] of [[0, 1], [0.25, 0.925], [0.6, 0.82], [0.83, 0.3485], [1, 0]] as const) {
    expect(layers(value, 0.12, 0.82).panel).toBeCloseTo(expected, 5);
  }
  for (const theme of themes) {
    const themeCss = readFileSync(`src/styles/themes/${theme}.css`, 'utf8');
    const background = mix(hexColor(themeCss, 'theme-glass-menu-c'), [255, 255, 255], 0.92);
    for (const token of ['color-on-surface', 'color-on-surface-variant']) {
      const contrast = (luminance(hexColor(themeCss, token)) + 0.05) / (luminance(background) + 0.05);
      expect(contrast).toBeGreaterThanOrEqual(4.5);
    }
  }
});
