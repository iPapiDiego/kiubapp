import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../../public/theme-init.js', import.meta.url), 'utf8');

function applyTheme(theme: string | null, prefersDark: boolean) {
  const attrs = new Map<string, string>();
  const listeners: (() => void)[] = [];
  const storage: Record<string, string | null> = { theme };
  const query = {
    matches: prefersDark,
    addEventListener: (_event: string, listener: () => void) => listeners.push(listener),
  };
  const window = {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => query,
  };
  const document = {
    documentElement: { setAttribute: (key: string, value: string) => attrs.set(key, value) },
  };
  new Function('window', 'document', code)(window, document);
  return { attrs, listeners, storage, query };
}

describe('tema inicial antes del pintado', () => {
  test('por defecto es claro aunque el sistema pida oscuro', () => {
    expect(applyTheme(null, true).attrs.get('data-theme')).toBe('light');
    expect(applyTheme('otro', true).attrs.get('data-theme')).toBe('light');
  });

  test('respeta dark/light guardados', () => {
    expect(applyTheme('dark', false).attrs.get('data-theme')).toBe('dark');
    expect(applyTheme('light', true).attrs.get('data-theme')).toBe('light');
  });

  test('system sigue prefers-color-scheme y solo reacciona si sigue en system', () => {
    const state = applyTheme('system', true);
    expect(state.attrs.get('data-theme')).toBe('dark');
    state.query.matches = false;
    state.listeners.forEach((listener) => listener());
    expect(state.attrs.get('data-theme')).toBe('light');
    state.storage.theme = 'dark';
    state.query.matches = true;
    state.listeners.forEach((listener) => listener());
    expect(state.attrs.get('data-theme')).toBe('light');
  });
});
