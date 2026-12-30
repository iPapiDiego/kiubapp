import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const ALL_THEMES = [
  'light',
  'dark',
  'macos',
  'grafito-oscuro',
  'oled',
  'cristal-oscuro',
  'cristal-puro',
] as const;
const PALETTE = {
  macos: { primary: '#86d3b4', active: '#21463d' },
  'cristal-puro': { primary: '#21c063', active: '#3a3a3a' },
  oled: { primary: '#78cf95', active: '#1e3b2a' },
  'grafito-oscuro': { primary: '#8fcfa6', active: '#30493a' },
} as const;
const BLUE_OR_NEUTRAL = ['macos', 'cristal-puro', 'oled', 'grafito-oscuro'] as const;

function tokens(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    map.set(match[1]!, match[2]!.toLowerCase());
  }
  return map;
}

function rgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function luminance(hex: string): number {
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: string, b: string): number {
  const one = luminance(a);
  const two = luminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

describe('diálogos y emergentes opacos en los 7 temas', () => {
  test('todos los diálogos usan una superficie cubierta por la regla opaca', () => {
    const global = expandedGlobalCss();
    for (const selector of [
      '.glass-menu',
      'dialog.glass-float',
      'dialog.glass-menu',
      "[role='dialog'].glass-menu",
      "[role='alertdialog'].glass-menu",
      '.glass-float.fixed',
    ]) {
      expect(global).toContain(selector);
    }
    expect(global).toMatch(
      /background-color:\s*color-mix\(\s*in srgb,\s*var\(--glass-menu-surface\)\s+var\(--glass-menu-alpha,\s*var\(--glass-menu-opacity,\s*96%\)\),\s*transparent\s*\)\s*!important/,
    );
    for (const path of [
      'src/components/whatsapp/settings/SettingsStorage.astro',
      'src/components/whatsapp/settings/SettingsPinDialog.astro',
      'src/components/whatsapp/gallery/GalleryLightbox.svelte',
      'src/components/whatsapp/status/StatusComposer.svelte',
      'src/components/whatsapp/profile/ProfileQrDialog.svelte',
    ]) {
      const source = read(path);
      const start = source.indexOf('<dialog');
      const dialog = source.slice(start, start + 900);
      expect(dialog, path).toMatch(/glass-(?:menu|float)/);
    }
  });

  test('los temas de escritorio fijan su opacidad base opcional y los azules/neutros no heredan el verde', () => {
    const expected: Record<(typeof ALL_THEMES)[number], number> = {
      light: 96,
      dark: 96,
      macos: 50,
      'grafito-oscuro': 90,
      oled: 90,
      'cristal-oscuro': 50,
      'cristal-puro': 28,
    };
    for (const theme of ALL_THEMES) {
      const css = read(`src/styles/themes/${theme}.css`);
      const opacity = css.match(/--theme-glass-menu-o:\s*(\d+)%/);
      expect(opacity, theme).not.toBeNull();
      expect(Number(opacity?.[1]), theme).toBe(expected[theme]);
      expect(css, theme).not.toContain('--theme-glass-menu-c');
    }
    for (const theme of BLUE_OR_NEUTRAL) {
      const css = read(`src/styles/themes/${theme}.css`);
      const map = tokens(css);
      expect(map.get('--color-primary'), theme).toBe(PALETTE[theme].primary);
      for (const surface of [
        '--color-background',
        '--color-surface',
        '--color-surface-container-high',
        '--color-surface-container-highest',
      ]) {
        expect(map.get(surface), `${theme} ${surface}`).not.toBe('#0f1510');
        expect(map.get(surface), `${theme} ${surface}`).not.toBe('#262b26');
        expect(map.get(surface), `${theme} ${surface}`).not.toBe('#313631');
      }
      expect(map.get('--color-secondary-container'), theme).not.toBe('#2c4e36');
      expect(
        contrast(
          map.get('--color-on-secondary-container')!,
          map.get('--color-secondary-container')!,
        ),
      ).toBeGreaterThanOrEqual(4.5);
      expect(map.get('--color-active-container'), theme).toBe(PALETTE[theme].active);
    }
    for (const theme of ['macos', 'cristal-puro'] as const) {
      const map = tokens(read(`src/styles/themes/${theme}.css`));
      const [r, g, b] = rgb(map.get('--color-surface-container-high')!);
      expect(b, theme).toBeGreaterThan(r);
      expect(b, theme).toBeGreaterThan(g);
    }
    for (const theme of ['oled', 'grafito-oscuro'] as const) {
      const map = tokens(read(`src/styles/themes/${theme}.css`));
      const channels = rgb(map.get('--color-surface-container-high')!);
      expect(Math.max(...channels) - Math.min(...channels), theme).toBeLessThanOrEqual(16);
    }
  });
});

describe('PinPad con superficies y contraste propios', () => {
  test('usa las variables de superficie del tema y texto con contraste AA', () => {
    const pinPad = read('src/components/ui/PinPad.astro');
    expect(pinPad).toContain('pin-key');
    expect(pinPad).toContain('var(--color-surface-container-high)');
    expect(pinPad).toContain('var(--color-surface-container-highest)');
    expect(pinPad).toContain('text-on-surface');
    for (const theme of ALL_THEMES) {
      const map = tokens(read(`src/styles/themes/${theme}.css`));
      const text = map.get('--color-on-surface')!;
      for (const surface of [
        '--color-surface-container-high',
        '--color-surface-container-highest',
        '--color-surface-container-lowest',
      ]) {
        expect(contrast(text, map.get(surface)!), `${theme} ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    const oled = read('src/styles/themes/oled.css');
    const grafito = read('src/styles/themes/grafito-oscuro.css');
    expect(oled).not.toContain('background-color: #2c4e36');
    expect(oled).not.toContain('background-color: #0f7b45');
    expect(grafito).not.toContain('background-color: #2c4e36');
  });

  test('los estados activos conservan el verde de acento en temas azules/neutros', () => {
    const desktop = read('src/styles/desktop-glass.css');
    expect(desktop).toContain('var(--color-active-container, var(--color-secondary-container))');
    const global = expandedGlobalCss();
    for (const theme of BLUE_OR_NEUTRAL) {
      expect(global).toContain(`[data-theme='${theme}']`);
    }
    expect(global).toContain('var(--color-active-container)');
    expect(global).toContain('#empty-conversation .bg-primary');
  });
});

describe('Vincular dispositivo en tema claro', () => {
  test('los paneles interiores usan tono y borde visibles del tema', () => {
    const css = read('src/styles/themes/light.css');
    expect(css).toContain("html[data-theme='light'] #link-device .glass-float .glass-card");
    expect(css).toContain("html[data-theme='light'] #link-device .glass-float .glass-field");
    expect(css).toContain('background-color: var(--color-surface-container-low)');
    expect(css).toContain('color-mix(in srgb, var(--color-outline) 45%, transparent)');
  });
});
