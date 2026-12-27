import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('primer pintado y estilo del modo presentación', () => {
  function applyThemeInit(storage: Record<string, string | null>) {
    const code = readFileSync(new URL('../../public/theme-init.js', import.meta.url), 'utf8');
    const attrs = new Map<string, string>();
    const listeners = new Map<string, (event: unknown) => void>();
    const query = { matches: false, addEventListener: () => {} };
    const window = {
      localStorage: { getItem: (key: string) => storage[key] ?? null },
      matchMedia: () => query,
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
    };
    const document = {
      documentElement: { setAttribute: (key: string, value: string) => attrs.set(key, value) },
    };
    new Function('window', 'document', code)(window, document);
    return { attrs, listeners };
  }

  test('theme-init aplica data-presentation antes del pintado desde la copia local', () => {
    expect(applyThemeInit({ presentation: 'on' }).attrs.get('data-presentation')).toBe('on');
    expect(applyThemeInit({ presentation: 'off' }).attrs.get('data-presentation')).toBe('off');
    expect(applyThemeInit({}).attrs.get('data-presentation')).toBe('off');
    expect(applyThemeInit({ presentation: 'otro' }).attrs.get('data-presentation')).toBe('off');
  });

  test('theme-init cambia el atributo al recibir wa-presentation-change', () => {
    const state = applyThemeInit({ presentation: 'on' });
    const listener = state.listeners.get('wa-presentation-change');
    expect(listener).toBeDefined();
    listener?.({ detail: { active: false } });
    expect(state.attrs.get('data-presentation')).toBe('off');
    listener?.({ detail: { active: true } });
    expect(state.attrs.get('data-presentation')).toBe('on');
  });

  test('el CSS usa color transparente y opacity, sin blur ni filtros caros', () => {
    const css = readFileSync(new URL('../../src/styles/presentation.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toContain("html[data-presentation='on']");
    expect(css).toContain('color: transparent');
    expect(css).toContain('opacity: 0');
    expect(css).not.toMatch(/backdrop-filter|filter\s*:|blur\(/);
    expect(css).not.toMatch(/display\s*:\s*none|visibility\s*:\s*hidden/);
  });

  test('la selección y el resaltado de búsqueda no revelan texto marcado', () => {
    const css = readFileSync(new URL('../../src/styles/presentation.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const selectionRule = css.match(/[^{}]*::selection[^{}]*\{([^}]*)\}/g) ?? [];
    expect(selectionRule.some((rule) => rule.includes('[data-private]') && rule.includes('*::selection'))).toBe(true);
    for (const rule of selectionRule) {
      expect(rule).toContain('color: transparent');
      expect(rule).toContain('-webkit-text-fill-color: transparent');
    }
    // El buscador usa <mark>; el color de texto marcado también se tapa.
    expect(css).toMatch(/\[data-private\][^{]*\*\s*\{[^}]*color:\s*transparent/s);
    expect(css).not.toContain('::highlight');
  });

  test('el observador de títulos vigila cambios de title sin retener elementos', () => {
    const source = readFileSync(
      new URL('../../src/scripts/presentation-titles.ts', import.meta.url),
      'utf8',
    );
    expect(source).toMatch(/attributeFilter:\s*\[\s*'title'\s*\]/);
    expect(source).toMatch(/attributeOldValue|attributes:\s*true/);
    expect(source).toContain('new WeakMap<Element');
    expect(source).not.toContain('new Map<Element');
    expect(source).not.toContain('hiddenTitles.clear');
  });
});
