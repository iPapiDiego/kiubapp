import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_GLASS_TRANSPARENCY, GLASS_MATERIALS, parseGlassMaterial,
  parseGlassTransparency, setupGlassPreferences,
} from '../../src/scripts/glass-preferences';

describe('transparencia y material del cristal', () => {
  test('valida enteros, rechaza valores inválidos y migra la intensidad anterior', () => {
    for (const value of ['', ' ', 'NaN', 'Infinity', '0x10', '1e2', '-1', '101', '34.6']) {
      expect(parseGlassTransparency(value)).toBe(DEFAULT_GLASS_TRANSPARENCY);
    }
    expect(parseGlassTransparency(null)).toBe(60);
    expect(parseGlassTransparency('0')).toBe(0);
    expect(parseGlassTransparency('100')).toBe(100);
    expect(parseGlassTransparency(null, '50')).toBe(60);
    expect(parseGlassTransparency(null, '0')).toBe(75);
    expect(parseGlassTransparency(null, '100')).toBe(45);
    expect(parseGlassTransparency(null, 'bad')).toBe(60);
    expect(parseGlassTransparency('70', '0')).toBe(70);
    expect(parseGlassMaterial('invalid')).toBe('auto');
    for (const [value] of GLASS_MATERIALS) expect(parseGlassMaterial(value)).toBe(value);
    expect(parseGlassMaterial('none')).toBe('none');
  });

  test('el arranque restaura transparencia y valida el material antes de invocar IPC', async () => {
    const init = readFileSync('public/theme-init.js', 'utf8');
    const startupMaterials = init.match(/var MATERIALS = (\[[^;]+\]);/)?.[1];
    expect(startupMaterials).toBeDefined();
    expect(new Function(`return ${startupMaterials}`)()).toEqual(GLASS_MATERIALS.map(([id]) => id));
    const events = new Map<string, (event?: any) => void>();
    const properties = new Map<string, string>();
    const calls: { command: string; args: unknown }[] = [];
    const storage = new Map<string, string>([
      ['theme', 'macos'], ['glass-intensity', '100'], ['glass-material', 'none'],
    ]);
    const root = {
      setAttribute() {}, style: {
        setProperty: (key: string, value: string) => properties.set(key, value),
        removeProperty: (key: string) => properties.delete(key),
      },
      classList: { add() {}, contains: () => true },
    };
    const window = {
      navigator: { userAgent: 'Mac' },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      getComputedStyle: () => ({ getPropertyValue: () => 'sidebar' }),
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener: (name: string, handler: (event?: any) => void) => events.set(name, handler),
      __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown) => { calls.push({ command, args }); } },
    };
    const document = { documentElement: root, addEventListener: (name: string, handler: () => void) => events.set(name, handler) };
    new Function('window', 'document', init)(window, document);
    expect(properties.get('--glass-transparency')).toBe('0.45');
    expect(JSON.parse(storage.get('glass-themes') ?? '{}')).toEqual({
      macos: { transparency: 45, material: 'none' },
    });
    for (const legacy of ['glass', 'glass-intensity', 'glass-transparency', 'glass-material', 'glass-extreme']) {
      expect(storage.has(legacy)).toBe(false);
    }
    events.get('DOMContentLoaded')?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'none', transparency: 45 } });
    events.get('wa-window-material')?.({ detail: 'unknown' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'sidebar', transparency: 45 } });
  });

  test('persiste, actualiza el porcentaje y oculta el control en temas con prisma', () => {
    const prior = { document: globalThis.document, window: globalThis.window, localStorage: globalThis.localStorage,
      requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const saved = new Map<string, string>([['glass-intensity', '70'], ['glass-material', 'menu']]);
    const handlers = new Map<string, () => void>();
    const windowHandlers = new Map<string, () => void>();
    const props = new Map<string, string>();
    const section = { hidden: true };
    const output = { textContent: '' };
    const slider = { value: '', setAttribute() {}, addEventListener: (name: string, fn: () => void) => handlers.set(`slider:${name}`, fn) };
    const material = { value: '', addEventListener: (name: string, fn: () => void) => handlers.set(`material:${name}`, fn) };
    const root = { dataset: { windowBackdrop: 'desktop' }, style: { setProperty: (k: string, v: string) => props.set(k, v) } };
    const nodes: Record<string, unknown> = { 'desktop-glass-controls': section, 'glass-transparency': slider, 'glass-transparency-value': output, 'glass-material': material };
    Object.assign(globalThis, {
      document: { documentElement: root, getElementById: (id: string) => nodes[id] ?? null },
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
        removeItem: (key: string) => { saved.delete(key); },
      },
      window: { addEventListener: (name: string, fn: () => void) => windowHandlers.set(name, fn), dispatchEvent() {} },
      requestAnimationFrame: (fn: () => void) => { fn(); return 1; }, cancelAnimationFrame() {},
    });
    try {
      setupGlassPreferences();
      expect(section.hidden).toBe(false);
      expect(slider.value).toBe('54');
      expect(saved.get('glass-themes')).toBe('{"light":{"transparency":54,"material":"menu"}}');
      expect(saved.has('glass-transparency')).toBe(false);
      expect(saved.has('glass-intensity')).toBe(false);
      expect(props.get('--glass-transparency')).toBe('0.54');
      slider.value = '100';
      handlers.get('slider:input')?.();
      expect(saved.get('glass-themes')).toBe('{"light":{"transparency":100,"material":"menu"}}');
      expect(props.get('--glass-transparency')).toBe('1');
      expect(output.textContent).toBe('100 %');
      root.dataset.windowBackdrop = 'prism';
      windowHandlers.get('wa-theme-preference')?.();
      expect(section.hidden).toBe(true);
    } finally { Object.assign(globalThis, prior); }
  });
  test('usa el defecto del tema hasta que se mueva el deslizador', () => {
    const prior = { document: globalThis.document, window: globalThis.window, localStorage: globalThis.localStorage,
      getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const saved = new Map<string, string>();
    const handlers = new Map<string, () => void>();
    const events = new Map<string, () => void>();
    const props = new Map<string, string>();
    let themeDefault = '0.8';
    const store = {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => { saved.set(k, v); },
      removeItem: (k: string) => { saved.delete(k); },
    };
    const slider = { value: '', setAttribute() {}, addEventListener: (name: string, fn: () => void) => handlers.set(name, fn) };
    const nodes: Record<string, unknown> = { 'desktop-glass-controls': { hidden: true }, 'glass-transparency': slider,
      'glass-transparency-value': { textContent: '' }, 'glass-material': { value: '', addEventListener() {} } };
    Object.assign(globalThis, {
      document: { documentElement: { dataset: { windowBackdrop: 'desktop' }, style: {
        setProperty: (k: string, v: string) => props.set(k, v),
        removeProperty: (k: string) => { props.delete(k); },
      } }, getElementById: (id: string) => nodes[id] ?? null },
      localStorage: store,
      getComputedStyle: () => ({ getPropertyValue: () => themeDefault }),
      window: { addEventListener: (name: string, fn: () => void) => events.set(name, fn), dispatchEvent() {} },
      requestAnimationFrame: (fn: () => void) => { fn(); return 1; }, cancelAnimationFrame() {},
    });
    try {
      setupGlassPreferences();
      expect(slider.value).toBe('80');
      expect(saved.has('glass-themes')).toBe(false);
      expect(props.has('--glass-transparency')).toBe(false);
      themeDefault = '';
      events.get('wa-theme-preference')?.();
      expect(slider.value).toBe('60');
      slider.value = '73';
      handlers.get('input')?.();
      themeDefault = '0.8';
      events.get('wa-theme-preference')?.();
      expect(slider.value).toBe('73');
      expect(saved.get('glass-themes')).toBe('{"light":{"transparency":73}}');
      expect(props.get('--glass-transparency')).toBe('0.73');
    } finally { Object.assign(globalThis, prior); }
  });

});
