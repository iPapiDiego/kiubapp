import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  clampGlassIntensity, GLASS_MATERIALS, parseGlassIntensity, parseGlassMaterial, setupGlassPreferences,
} from '../../src/scripts/glass-preferences';

describe('intensidad y material del cristal', () => {
  test('valida lo guardado y limita los valores del control', () => {
    for (const value of [null, '', ' ', 'NaN', 'Infinity', '0x10', '1e2', 'abc']) {
      expect(parseGlassIntensity(value)).toBe(50);
    }
    expect(parseGlassIntensity('-12')).toBe(0);
    expect(parseGlassIntensity('150')).toBe(100);
    expect(parseGlassIntensity('34.6')).toBe(35);
    expect(clampGlassIntensity(-10)).toBe(0);
    expect(clampGlassIntensity(110)).toBe(100);
    expect(clampGlassIntensity(Number.NaN)).toBe(50);
    expect(parseGlassMaterial('invalid')).toBe('auto');
    expect(parseGlassMaterial(null)).toBe('auto');
    for (const [value] of GLASS_MATERIALS) expect(parseGlassMaterial(value)).toBe(value);
  });

  test('cada tema declara tinte y paneles, y el CSS acota su intensidad a macOS', () => {
    const global = readFileSync('src/styles/global.css', 'utf8');
    expect(global).toContain("html[data-window-backdrop='desktop'].platform-macos {");
    expect(global).toContain('--glass-intensity-factor: calc(0.85 + 0.3 * var(--glass-intensity, 0.5))');
    for (const id of ['grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos']) {
      const css = readFileSync(`src/styles/themes/${id}.css`, 'utf8');
      const tint = css.match(/--window-tint: rgb\((\d+ \d+ \d+) \/ (\d+)%\);/);
      expect(tint).not.toBeNull();
      expect(css).toContain(`--window-tint-rgb: ${tint?.[1]};`);
      expect(css).toContain(`--window-tint-o: ${tint?.[2]}%;`);
      expect(Number(tint?.[2])).toBeGreaterThanOrEqual(20);
      expect(Number(tint?.[2])).toBeLessThanOrEqual(40);
      for (const part of ['rail', 'panel', 'main', 'bubble-in', 'bubble-out']) {
        expect(css).toMatch(new RegExp(`--theme-glass-${part}-o: \\d+%;`));
        expect(global).toContain(`--glass-${part}-o: clamp(`);
      }
    }
  });

  test('el arranque restaura intensidad y valida el material antes de invocar IPC', async () => {
    const init = readFileSync('public/theme-init.js', 'utf8');
    const startupMaterials = init.match(/var MATERIALS = (\[[^;]+\]);/)?.[1];
    expect(startupMaterials).toBeDefined();
    expect(new Function(`return ${startupMaterials}`)()).toEqual(GLASS_MATERIALS.map(([id]) => id));
    const events = new Map<string, (event?: any) => void>();
    const properties = new Map<string, string>();
    const calls: { command: string; args: unknown }[] = [];
    const storage: Record<string, string> = { theme: 'macos', 'glass-intensity': '140', 'glass-material': 'popover' };
    const root = {
      setAttribute() {}, style: { setProperty: (key: string, value: string) => properties.set(key, value) },
      classList: { add() {}, contains: () => true },
    };
    const window = {
      navigator: { userAgent: 'Mac' }, localStorage: { getItem: (key: string) => storage[key] ?? null },
      getComputedStyle: () => ({ getPropertyValue: () => 'sidebar' }),
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener: (name: string, handler: (event?: any) => void) => events.set(name, handler),
      __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown) => { calls.push({ command, args }); } },
    };
    const document = { documentElement: root, addEventListener: (name: string, handler: () => void) => events.set(name, handler) };
    new Function('window', 'document', init)(window, document);
    expect(properties.get('--glass-intensity')).toBe('1');
    events.get('DOMContentLoaded')?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'popover' } });
    events.get('wa-window-material')?.({ detail: 'unknown' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'sidebar' } });
    events.get('wa-theme-preference')?.({ detail: 'light' });
    events.get('wa-window-material')?.({ detail: 'hud' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'sidebar' } });
  });

  test('los controles persisten, limitan y se ocultan al cambiar a un tema con prisma', () => {
    const prior = { document: globalThis.document, window: globalThis.window, localStorage: globalThis.localStorage };
    const saved = new Map([['glass-intensity', '70'], ['glass-material', 'menu']]);
    const handlers = new Map<string, () => void>();
    const windowHandlers = new Map<string, () => void>();
    const props = new Map<string, string>();
    const section = { hidden: true };
    const output = { textContent: '' };
    const slider = { value: '', setAttribute() {}, addEventListener: (name: string, fn: () => void) => handlers.set(`slider:${name}`, fn) };
    const material = { value: '', addEventListener: (name: string, fn: () => void) => handlers.set(`material:${name}`, fn) };
    const root = { dataset: { windowBackdrop: 'desktop' }, style: { setProperty: (k: string, v: string) => props.set(k, v) } };
    const nodes: Record<string, unknown> = { 'desktop-glass-controls': section, 'glass-intensity': slider, 'glass-intensity-value': output, 'glass-material': material };
    Object.assign(globalThis, {
      document: { documentElement: root, getElementById: (id: string) => nodes[id] ?? null },
      localStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) },
      window: { addEventListener: (name: string, fn: () => void) => windowHandlers.set(name, fn), dispatchEvent() {} },
    });
    try {
      setupGlassPreferences();
      expect(section.hidden).toBe(false);
      expect(slider.value).toBe('70');
      expect(material.value).toBe('menu');
      expect(props.get('--glass-intensity')).toBe('0.7');
      slider.value = '180';
      handlers.get('slider:input')?.();
      expect(slider.value).toBe('100');
      expect(saved.get('glass-intensity')).toBe('100');
      material.value = 'full-screen-ui';
      handlers.get('material:change')?.();
      expect(saved.get('glass-material')).toBe('full-screen-ui');
      root.dataset.windowBackdrop = 'prism';
      windowHandlers.get('wa-theme-preference')?.();
      expect(section.hidden).toBe(true);
    } finally {
      Object.assign(globalThis, prior);
    }
  });
});
