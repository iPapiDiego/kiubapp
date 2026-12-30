import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setupThemeOptions } from '../../src/scripts/theme-options';
import {
  THEMES,
  getTheme,
  parseTheme,
  resolveTheme,
  resolveThemeAttributes,
  themeBackdrop,
  themeScheme,
  type ThemeId,
  type ThemePreference,
} from '../../src/scripts/themes';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const initCode = read('public/theme-init.js');
const rawGlobalCss = read('src/styles/global.css');
const globalCss = expandedGlobalCss();
const appearance = read('src/components/whatsapp/settings/SettingsAppearance.astro');

/** Temas nuevos creados a partir de los mockups de `mockup/theme/`. */
const MOCKUP_THEMES = [
  { id: 'grafito-oscuro', label: 'Grafito oscuro', fallback: '#1a1c1e' },
  { id: 'oled', label: 'OLED', fallback: '#000000' },
  { id: 'cristal-oscuro', label: 'Cristal oscuro', fallback: '#0f1510' },
  { id: 'cristal-puro', label: 'Cristal puro', fallback: '#10161c' },
  { id: 'macos', label: 'Liquid Glass macOS', fallback: '#0e1624' },
] as const;

const CONTRACT_TOKENS = [
  '--color-primary',
  '--color-on-primary',
  '--color-primary-container',
  '--color-on-primary-container',
  '--color-secondary',
  '--color-on-secondary',
  '--color-secondary-container',
  '--color-on-secondary-container',
  '--color-tertiary',
  '--color-on-tertiary',
  '--color-tertiary-container',
  '--color-on-tertiary-container',
  '--color-error',
  '--color-on-error',
  '--color-error-container',
  '--color-on-error-container',
  '--color-background',
  '--color-on-background',
  '--color-surface',
  '--color-surface-dim',
  '--color-surface-bright',
  '--color-surface-container-lowest',
  '--color-surface-container-low',
  '--color-surface-container',
  '--color-surface-container-high',
  '--color-surface-container-highest',
  '--color-on-surface',
  '--color-surface-variant',
  '--color-on-surface-variant',
  '--color-outline',
  '--color-outline-variant',
  '--color-inverse-surface',
  '--color-inverse-on-surface',
  '--color-inverse-primary',
  '--color-shadow',
  '--color-scrim',
  '--color-read',
  '--color-tick',
  '--color-glass-specular',
  '--wa-accent',
  '--prism-base',
  '--prism-image',
  '--glass-base',
] as const;

function declarations(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1], match[2].trim());
  }
  return map;
}

function extractLiteral(name: string): Record<string, string> {
  const match = initCode.match(new RegExp(`var ${name} = (\\{[^;]*\\});`));
  if (!match) throw new Error(`No se encontró ${name} en public/theme-init.js`);
  return new Function(`return (${match[1]})`)() as Record<string, string>;
}

function hexToRgb(value: string): [number, number, number] {
  const hex = value.replace('#', '');
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function luminance(rgb: [number, number, number]): number {
  const channels = rgb
    .map((value) => value / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const l1 = luminance(hexToRgb(a));
  const l2 = luminance(hexToRgb(b));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function resolvedToken(map: Map<string, string>, name: string): string {
  let value = map.get(name) ?? '';
  while (value.startsWith('var(')) {
    const wrapped = value.slice(4, -1).trim();
    value = map.get(wrapped) ?? '';
  }
  return value;
}

function applyTheme(theme: string | null, prefersDark: boolean) {
  const attrs = new Map<string, string>();
  const storage: Record<string, string | null> = { theme };
  const window: Record<string, unknown> = {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => ({ matches: prefersDark, addEventListener: () => {} }),
  };
  const document = {
    documentElement: { setAttribute: (key: string, value: string) => attrs.set(key, value) },
  };
  new Function('window', 'document', initCode)(window, document);
  return attrs;
}

describe('temas de los mockups', () => {
  test('están registrados con etiqueta, esquema oscuro, fondo de escritorio y swatches', () => {
    for (const expected of MOCKUP_THEMES) {
      const theme = getTheme(expected.id);
      expect(theme).toBeDefined();
      expect(theme?.id).toBe(expected.id);
      expect(theme?.label).toBe(expected.label);
      expect(theme?.note.trim().length).toBeGreaterThan(0);
      expect(theme?.scheme).toBe('dark');
      expect(theme?.backdrop).toBe('desktop');
      expect(theme?.systemDefault).toBe(false);
      expect(theme?.swatches.length).toBeGreaterThanOrEqual(3);
      for (const swatch of theme?.swatches ?? []) {
        expect(swatch).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
      expect(parseTheme(expected.id)).toBe(expected.id);
      expect(resolveTheme(expected.id as ThemeId, false)).toBe(expected.id);
      expect(resolveThemeAttributes(expected.id as ThemeId, false)).toEqual({
        theme: expected.id,
        scheme: 'dark',
      });
      expect(themeScheme(expected.id)).toBe('dark');
      expect(themeBackdrop(expected.id)).toBe('desktop');
      expect(themeBackdrop('tema-eliminado')).toBe('prism');
    }
    expect(getTheme('light')?.backdrop).toBe('prism');
    expect(getTheme('dark')?.backdrop).toBe('prism');
    // Claro y Oscuro siguen siendo los temas de «Sistema».
    expect(THEMES.find((theme) => theme.scheme === 'light' && theme.systemDefault)?.id).toBe('light');
    expect(THEMES.find((theme) => theme.scheme === 'dark' && theme.systemDefault)?.id).toBe('dark');
  });

  test('cada archivo declara los 43 tokens y el contrato de escritorio transparente', () => {
    for (const { id, fallback } of MOCKUP_THEMES) {
      const css = read(`src/styles/themes/${id}.css`);
      expect(css).toContain(`html[data-theme="${id}"]`);
      const map = declarations(css);
      for (const token of CONTRACT_TOKENS) expect(map.has(token)).toBe(true);
      expect(map.get('--window-backdrop')).toBe('desktop');
      expect(map.get('--window-fallback')).toBe(fallback);
      expect(map.get('--prism-base')).toBe('transparent');
      expect(map.get('--prism-image')).toBe('none');
      const dim = Number(map.get('--theme-glass-dim'));
      expect(dim).toBeGreaterThan(0);
      expect(dim).toBeLessThanOrEqual(1);
      for (const [token] of map) {
        if (token.startsWith('--glass-')) expect(token).toBe('--glass-base');
      }
    }
    for (const id of ['light', 'dark']) {
      const map = declarations(read(`src/styles/themes/${id}.css`));
      expect(map.has('--window-backdrop')).toBe(false);
      expect(map.get('--prism-base')).not.toBe('transparent');
      expect(map.get('--prism-image')).not.toBe('none');
    }
  });

  test('los tokens semánticos, leído y ticks cumplen contraste AA', () => {
    const groups = ['primary', 'secondary', 'tertiary', 'error'] as const;
    const surfaces = [
      'background',
      'surface',
      'surface-container-lowest',
      'surface-container-low',
      'surface-container',
      'surface-container-high',
      'surface-container-highest',
    ] as const;
    for (const { id } of MOCKUP_THEMES) {
      const map = declarations(read(`src/styles/themes/${id}.css`));
      const pairs: [string, string][] = [];
      for (const group of groups) {
        pairs.push([`--color-on-${group}`, `--color-${group}`]);
        pairs.push([`--color-on-${group}-container`, `--color-${group}-container`]);
      }
      pairs.push(['--color-on-background', '--color-background']);
      pairs.push(['--color-on-error', '--color-error']);
      pairs.push(['--color-inverse-on-surface', '--color-inverse-surface']);
      for (const surface of surfaces) {
        pairs.push(['--color-on-surface', `--color-${surface}`]);
        pairs.push(['--color-on-surface-variant', `--color-${surface}`]);
      }
      for (const bubble of ['--color-secondary-container', '--color-background', '--color-surface-container-low', '--color-surface-container-high', '--glass-base']) {
        pairs.push(['--color-read', bubble]);
        pairs.push(['--color-tick', bubble]);
      }
      for (const [foreground, background] of pairs) {
        const fg = resolvedToken(map, foreground);
        const bg = resolvedToken(map, background);
        expect(fg).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(bg).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
      for (const surface of surfaces) {
        const outline = resolvedToken(map, '--color-outline');
        const bg = resolvedToken(map, `--color-${surface}`);
        expect(contrast(outline, bg)).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe('fondo de escritorio y arranque sin parpadeo', () => {
  test('theme-init aplica data-window-backdrop y coincide con el registro', () => {
    expect(extractLiteral('THEME_BACKDROPS')).toEqual(
      Object.fromEntries(THEMES.map((theme) => [theme.id, theme.backdrop])),
    );
    for (const theme of THEMES) {
      for (const prefersDark of [false, true]) {
        const attrs = applyTheme(theme.id, prefersDark);
        expect(attrs.get('data-theme')).toBe(theme.id);
        expect(attrs.get('data-scheme')).toBe(theme.scheme);
        expect(attrs.get('data-window-backdrop')).toBe(theme.backdrop);
      }
    }
    const unknown = applyTheme('tema-eliminado', true);
    expect(unknown.get('data-theme')).toBe('light');
    expect(unknown.get('data-scheme')).toBe('light');
    expect(unknown.get('data-window-backdrop')).toBe('prism');
  });

  test('global.css oculta el prisma, usa respaldo sólido sin macOS nativo y oscurece el cristal en macOS', () => {
    expect(globalCss).toMatch(/html\[data-window-backdrop='desktop'\]\s+\.prism-backdrop\s*\{[^}]*display:\s*none/);
    expect(globalCss).toMatch(
      /html\[data-window-backdrop='desktop'\]:not\(\.platform-macos\)\s*\{[^}]*background-color:\s*var\(--window-fallback/,
    );
    expect(globalCss).toMatch(
      /html\[data-window-backdrop='desktop'\]\.platform-macos\s+\.glass-window\s*\{[^}]*brightness\(var\(--theme-glass-dim/,
    );
    expect(globalCss).toMatch(/prefers-reduced-transparency:\s*reduce[\s\S]*--window-fallback/);
    expect(rawGlobalCss).not.toContain('html[data-theme=');
  });
});

describe('selección de los temas nuevos desde Ajustes', () => {
  test('las tarjetas salen del registro y setupThemeOptions notifica el tema elegido', () => {
    expect(appearance).toContain('listThemes()');
    expect(appearance).toContain('data-theme-options');
    expect(appearance).toContain('data-theme-option={theme.id}');
    for (const { id } of MOCKUP_THEMES) expect(appearance).not.toContain(id);

    const listeners = new Map<string, ((event: unknown) => void)[]>();
    const focused: number[] = [];
    const buttons = [...THEMES.map((theme) => theme.id), 'system'].map((id, index) => ({
      dataset: { themeOption: id },
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        if (type !== 'click') return;
        listeners.set(id, [...(listeners.get(id) ?? []), listener]);
      },
      focus: () => focused.push(index),
    }));
    const groupListeners = new Map<string, (event: unknown) => void>();
    const group = {
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        groupListeners.set(type, listener);
      },
    };
    const previousDocument = globalThis.document;
    const previousKeyboardEvent = (globalThis as Record<string, unknown>).KeyboardEvent;
    (globalThis as Record<string, unknown>).document = {
      querySelectorAll: (selector: string) => (selector === '[data-theme-option]' ? buttons : []),
      querySelector: (selector: string) => (selector === '[data-theme-options]' ? group : null),
      activeElement: buttons[0],
    };
    class FakeKeyboardEvent {
      key: string;
      preventDefault() {}
      constructor(key: string) {
        this.key = key;
      }
    }
    (globalThis as Record<string, unknown>).KeyboardEvent = FakeKeyboardEvent;
    try {
      const selected: ThemePreference[] = [];
      setupThemeOptions((preference) => selected.push(preference));
      for (const { id } of MOCKUP_THEMES) {
        listeners.get(id)?.[0]?.({});
      }
      listeners.get('system')?.[0]?.({});
      expect(selected).toEqual([...MOCKUP_THEMES.map(({ id }) => id), 'system']);
      for (const { id } of MOCKUP_THEMES) expect(parseTheme(id)).toBe(id);

      groupListeners.get('keydown')?.(new FakeKeyboardEvent('ArrowRight'));
      groupListeners.get('keydown')?.(new FakeKeyboardEvent('End'));
      expect(focused).toEqual([1, buttons.length - 1]);
    } finally {
      (globalThis as Record<string, unknown>).document = previousDocument;
      if (previousKeyboardEvent === undefined) {
        delete (globalThis as Record<string, unknown>).KeyboardEvent;
      } else {
        (globalThis as Record<string, unknown>).KeyboardEvent = previousKeyboardEvent;
      }
    }
  });
});
