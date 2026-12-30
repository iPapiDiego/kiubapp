import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_THEME,
  SYSTEM_THEME,
  THEMES,
  getTheme,
  isThemeId,
  listThemes,
  parseTheme,
  resolveTheme,
  resolveThemeAttributes,
  systemThemeFor,
  themeScheme,
  type ThemeId,
  type ThemeScheme,
} from '../../src/scripts/themes';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const initCode = read('public/theme-init.js');
const globalImports = read('src/styles/global.css');
const globalCss = expandedGlobalCss();

/** Tokens que todo tema debe declarar en html[data-theme="<id>"]. */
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

function declaredTokens(css: string): Set<string> {
  return new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]));
}

function extractLiteral(name: string): Record<string, string> {
  const match = initCode.match(new RegExp(`var ${name} = (\\{[^;]*\\});`));
  if (!match) throw new Error(`No se encontró ${name} en public/theme-init.js`);
  return new Function(`return (${match[1]})`)() as Record<string, string>;
}

interface HarnessOptions {
  bridge?: { invoke: (command: string, args: unknown) => Promise<unknown> };
}

function applyTheme(theme: string | null, prefersDark: boolean, options: HarnessOptions = {}) {
  const attrs = new Map<string, string>();
  const listeners: (() => void)[] = [];
  const storage: Record<string, string | null> = { theme };
  const query = {
    matches: prefersDark,
    addEventListener: (_event: string, listener: () => void) => listeners.push(listener),
  };
  const window: Record<string, unknown> = {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => query,
  };
  if (options.bridge) window.__TAURI_INTERNALS__ = options.bridge;
  const document = {
    documentElement: { setAttribute: (key: string, value: string) => attrs.set(key, value) },
  };
  new Function('window', 'document', initCode)(window, document);
  return { attrs, listeners, storage, query };
}

describe('registro de temas', () => {
  test('expone temas únicos con metadatos completos y swatches válidos', () => {
    const themes = listThemes();
    expect(themes).toEqual(THEMES);
    expect(themes.length).toBeGreaterThanOrEqual(2);
    expect(themes.map((theme) => theme.id)).toContain('light');
    expect(themes.map((theme) => theme.id)).toContain('dark');
    expect(new Set(themes.map((theme) => theme.id)).size).toBe(themes.length);
    for (const theme of themes) {
      expect(theme.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(theme.label.trim().length).toBeGreaterThan(0);
      expect(theme.note.trim().length).toBeGreaterThan(0);
      expect(['light', 'dark']).toContain(theme.scheme);
      expect(theme.swatches.length).toBeGreaterThanOrEqual(3);
      for (const swatch of theme.swatches) expect(swatch).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  test('cada esquema tiene un tema por defecto para Sistema', () => {
    for (const scheme of ['light', 'dark'] as ThemeScheme[]) {
      const chosen = systemThemeFor(scheme);
      expect(getTheme(chosen)?.scheme).toBe(scheme);
      expect(getTheme(chosen)?.systemDefault).toBe(true);
    }
    expect(systemThemeFor('light')).toBe('light');
    expect(systemThemeFor('dark')).toBe('dark');
  });

  test('valida ids guardados y cae a claro si el tema ya no existe', () => {
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme(SYSTEM_THEME)).toBe(SYSTEM_THEME);
    expect(parseTheme(null)).toBe(DEFAULT_THEME);
    expect(parseTheme('')).toBe('light');
    expect(parseTheme('tema-eliminado')).toBe('light');
    expect(isThemeId('light')).toBe(true);
    expect(isThemeId('system')).toBe(false);
    expect(isThemeId('tema-eliminado')).toBe(false);
    expect(getTheme('dark')?.label).toBe('Oscuro');
    expect(getTheme('tema-eliminado')).toBeUndefined();
    expect(themeScheme('dark')).toBe('dark');
    expect(themeScheme('tema-eliminado')).toBe('light');
  });

  test('resuelve system a los temas claro/oscuro del registro y respeta temas explícitos', () => {
    for (const prefersDark of [false, true]) {
      const expectedScheme = prefersDark ? 'dark' : 'light';
      expect(resolveTheme('system', prefersDark)).toBe(systemThemeFor(expectedScheme));
      expect(resolveThemeAttributes('system', prefersDark)).toEqual({
        theme: systemThemeFor(expectedScheme),
        scheme: expectedScheme,
      });
    }
    for (const theme of THEMES) {
      expect(resolveTheme(theme.id as ThemeId, true)).toBe(theme.id);
      expect(resolveTheme(theme.id as ThemeId, false)).toBe(theme.id);
      expect(resolveThemeAttributes(theme.id as ThemeId, false)).toEqual({
        theme: theme.id,
        scheme: theme.scheme,
      });
    }
    expect(resolveTheme('tema-eliminado' as ThemeId, false)).toBe('light');
  });
});

describe('arranque sin parpadeo (theme-init.js)', () => {
  test('la tabla id → scheme y los temas de Sistema coinciden con el registro', () => {
    expect(extractLiteral('THEME_SCHEMES')).toEqual(
      Object.fromEntries(THEMES.map((theme) => [theme.id, theme.scheme])),
    );
    expect(extractLiteral('SYSTEM_THEME')).toEqual({
      light: systemThemeFor('light'),
      dark: systemThemeFor('dark'),
    });
  });

  test('aplica data-theme y data-scheme para cada tema registrado', () => {
    for (const theme of THEMES) {
      for (const prefersDark of [false, true]) {
        const state = applyTheme(theme.id, prefersDark);
        expect(state.attrs.get('data-theme')).toBe(theme.id);
        expect(state.attrs.get('data-scheme')).toBe(theme.scheme);
      }
    }
  });

  test('system aplica el tema y esquema que pide el SO y reacciona al cambio', () => {
    const state = applyTheme('system', true);
    expect(state.attrs.get('data-theme')).toBe(systemThemeFor('dark'));
    expect(state.attrs.get('data-scheme')).toBe('dark');
    state.query.matches = false;
    state.listeners.forEach((listener) => listener());
    expect(state.attrs.get('data-theme')).toBe(systemThemeFor('light'));
    expect(state.attrs.get('data-scheme')).toBe('light');
  });

  test('un id guardado desconocido o ausente cae a light/light', () => {
    for (const stored of [null, 'tema-eliminado']) {
      const state = applyTheme(stored, true);
      expect(state.attrs.get('data-theme')).toBe('light');
      expect(state.attrs.get('data-scheme')).toBe('light');
    }
  });

  test('la ventana nativa recibe el scheme del tema o system, nunca un id nuevo', async () => {
    for (const theme of THEMES) {
      const calls: { command: string; args: unknown }[] = [];
      applyTheme(theme.id, false, {
        bridge: {
          invoke: (command, args) => {
            calls.push({ command, args });
            return Promise.resolve();
          },
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual([{ command: 'set_window_theme', args: { theme: theme.scheme } }]);
    }
    const calls: { command: string; args: unknown }[] = [];
    applyTheme('system', false, {
      bridge: {
        invoke: (command, args) => {
          calls.push({ command, args });
          return Promise.resolve();
        },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([{ command: 'set_window_theme', args: { theme: 'system' } }]);
  });
});

describe('contrato de tokens y CSS de temas', () => {
  test('el contrato documentado incluye los 43 tokens esperados', () => {
    expect(CONTRACT_TOKENS.length).toBe(43);
    expect(new Set(CONTRACT_TOKENS).size).toBe(CONTRACT_TOKENS.length);
  });

  test('cada tema registrado tiene archivo con su selector y todos los tokens', () => {
    const files = readdirSync(join(root, 'src/styles/themes')).filter((file) => file.endsWith('.css'));
    const expected = [...THEMES.map((theme) => `${theme.id}.css`), '_template.css'].sort();
    expect(files.sort()).toEqual(expected);
    for (const theme of THEMES) {
      const css = read(`src/styles/themes/${theme.id}.css`);
      expect(css).toContain(`html[data-theme="${theme.id}"]`);
      const declared = declaredTokens(css);
      for (const token of CONTRACT_TOKENS) expect(declared.has(token)).toBe(true);
    }
  });

  test('la plantilla comenta el selector y todos los tokens del contrato', () => {
    const template = read('src/styles/themes/_template.css');
    expect(template).toContain('html[data-theme="<id>"]');
    for (const token of CONTRACT_TOKENS) expect(template).toContain(token);
  });

  test('global.css importa los temas, usa data-scheme y conserva el cristal fuera de los temas', () => {
    expect(globalImports).toContain('@import "./themes/light.css"');
    expect(globalImports).toContain('@import "./themes/dark.css"');
    expect(globalCss).toMatch(
      /@custom-variant\s+dark\s*\(&:where\(\[data-scheme="dark"\],\s*\[data-scheme="dark"\]\s*\*\)\);/,
    );
    expect(globalCss).not.toMatch(/@custom-variant\s+dark[^;]*data-theme/);
    expect(globalCss).toMatch(/html\[data-scheme="light"\]\s*\{[^}]*color-scheme:\s*light/);
    expect(globalCss).toMatch(/html\[data-scheme="dark"\]\s*\{[^}]*color-scheme:\s*dark/);
    expect(globalImports).not.toContain(':root[data-theme=');
    expect(globalImports).not.toContain('html[data-theme=');
    expect(globalCss).toContain('--glass-window-o:');
    expect(globalCss).toContain('--glass-blur-window:');
    expect(globalCss).toContain("html[data-glass='satin']");
    expect(globalCss).toContain("html[data-glass='arctic']");
    for (const theme of THEMES) {
      const declared = declaredTokens(read(`src/styles/themes/${theme.id}.css`));
      for (const token of declared) {
        if (token.startsWith('--glass-')) expect(token).toBe('--glass-base');
      }
    }
  });
});
