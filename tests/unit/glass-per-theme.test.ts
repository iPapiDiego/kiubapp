import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  effectiveGlassTransparency,
  getThemeGlassPreferences,
  migrateLegacyGlassPreferences,
  parseGlassStyle,
  readThemeGlassPreferences,
  resetThemeGlassPreferences,
  resolveThemeGlassPreferences,
  saveThemeGlassPreference,
  setupGlassPreferences,
  themeDefaultMaterial,
  themeDefaultTransparency,
  type GlassPreferencesController,
} from '../../src/scripts/glass-preferences';

const initCode = readFileSync('public/theme-init.js', 'utf8');

function restoreGlobal(name: string, value: unknown): void {
  if (value === undefined) delete (globalThis as Record<string, unknown>)[name];
  else (globalThis as Record<string, unknown>)[name] = value;
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    storage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
      clear: () => data.clear(),
    },
  };
}

function withLocalStorage<T>(storage: unknown, run: () => T): T {
  const prior = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = storage;
  try {
    return run();
  } finally {
    restoreGlobal('localStorage', prior);
  }
}

describe('preferencias de cristal por tema', () => {
  test('valores por defecto de cada tema: translúcido, transparencia del tema, extrema apagada y material del tema', () => {
    const { data, storage } = memoryStorage();
    const priorComputed = (globalThis as Record<string, unknown>).getComputedStyle;
    const values: Record<string, string> = {
      '--theme-glass-transparency-default': '0.6',
      '--window-material': 'hud',
    };
    (globalThis as Record<string, unknown>).getComputedStyle = () => ({
      getPropertyValue: (name: string) => values[name] ?? '',
    });
    try {
      withLocalStorage(storage, () => {
        expect(resolveThemeGlassPreferences('oled')).toEqual({
          style: 'translucent', transparency: 60, extreme: false, material: 'hud',
        });
        expect(resolveThemeGlassPreferences('macos')).toEqual({
          style: 'translucent', transparency: 60, extreme: false, material: 'hud',
        });
        values['--theme-glass-transparency-default'] = '0.8';
        values['--window-material'] = 'sidebar';
        expect(resolveThemeGlassPreferences('cristal-oscuro')).toEqual({
          style: 'translucent', transparency: 80, extreme: false, material: 'sidebar',
        });
        values['--theme-glass-transparency-default'] = '';
        values['--window-material'] = '';
        expect(resolveThemeGlassPreferences('light')).toEqual({
          style: 'translucent', transparency: 60, extreme: false, material: 'auto',
        });
        expect(themeDefaultTransparency()).toBe(60);
        expect(themeDefaultMaterial()).toBe('auto');
        expect(parseGlassStyle('satin')).toBe('satin');
        expect(parseGlassStyle('arctic')).toBe('arctic');
        expect(parseGlassStyle('translucent')).toBe('translucent');
        expect(parseGlassStyle('otro')).toBe('translucent');
        expect(parseGlassStyle(null)).toBe('translucent');
        expect(data.has('glass-themes')).toBe(false);
      });
    } finally {
      restoreGlobal('getComputedStyle', priorComputed);
    }
  });

  test('guarda, valida y olvida preferencias por tema sin mezclarlas', () => {
    const { data, storage } = memoryStorage();
    withLocalStorage(storage, () => {
      saveThemeGlassPreference('macos', {
        style: 'satin', transparency: 42, extreme: true, material: 'none',
      });
      saveThemeGlassPreference('oled', { style: 'arctic' });
      expect(getThemeGlassPreferences('macos')).toEqual({
        style: 'satin', transparency: 42, extreme: true, material: 'none',
      });
      expect(getThemeGlassPreferences('oled')).toEqual({ style: 'arctic' });
      expect(getThemeGlassPreferences('cristal-puro')).toEqual({});
      expect(resolveThemeGlassPreferences('macos', getThemeGlassPreferences('macos')).style).toBe('satin');

      saveThemeGlassPreference('macos', {
        style: 'inventado' as never,
        transparency: 101,
        extreme: 'on' as never,
        material: 'inventado' as never,
      });
      expect(getThemeGlassPreferences('macos')).toEqual({
        style: 'satin', transparency: 42, extreme: true, material: 'none',
      });

      resetThemeGlassPreferences('macos');
      expect(getThemeGlassPreferences('macos')).toEqual({});
      expect(getThemeGlassPreferences('oled')).toEqual({ style: 'arctic' });

      data.set('glass-themes', '{roto');
      expect(readThemeGlassPreferences()).toEqual({});
      data.set('glass-themes', JSON.stringify({
        macos: { style: 'satin', transparency: 'oops', extreme: 'yes', material: 'menu' },
        roto: 12,
      }));
      expect(readThemeGlassPreferences()).toEqual({ macos: { style: 'satin', material: 'menu' } });
    });
  });

  test('migra las preferencias globales solo al tema activo y descarta valores inválidos', () => {
    const { data, storage } = memoryStorage({
      theme: 'oled',
      glass: 'satin',
      'glass-transparency': '42',
      'glass-material': 'hud',
      'glass-extreme': 'on',
    });
    const legacy = ['glass', 'glass-intensity', 'glass-transparency', 'glass-material', 'glass-extreme'];
    withLocalStorage(storage, () => {
      migrateLegacyGlassPreferences('oled');
      expect(readThemeGlassPreferences()).toEqual({
        oled: { style: 'satin', transparency: 42, extreme: true, material: 'hud' },
      });
      expect(getThemeGlassPreferences('macos')).toEqual({});
      for (const key of legacy) expect(data.has(key)).toBe(false);
    });

    const invalid = memoryStorage({
      glass: 'no-existe',
      'glass-transparency': '101',
      'glass-material': 'no-existe',
      'glass-extreme': 'quizá',
      'glass-intensity': 'no-numérica',
    });
    withLocalStorage(invalid.storage, () => {
      migrateLegacyGlassPreferences('cristal-puro');
      expect(readThemeGlassPreferences()).toEqual({});
      for (const key of legacy) expect(invalid.data.has(key)).toBe(false);
    });

    const mixed = memoryStorage({
      glass: 'arctic',
      'glass-transparency': 'inválida',
      'glass-material': 'menu',
      'glass-extreme': 'on',
    });
    withLocalStorage(mixed.storage, () => {
      migrateLegacyGlassPreferences('cristal-oscuro');
      expect(getThemeGlassPreferences('cristal-oscuro')).toEqual({
        style: 'arctic', extreme: true, material: 'menu',
      });
    });

    const intensity = memoryStorage({ 'glass-intensity': '100' });
    withLocalStorage(intensity.storage, () => {
      migrateLegacyGlassPreferences('dark');
      expect(getThemeGlassPreferences('dark')).toEqual({ transparency: 45 });
      expect(getThemeGlassPreferences('light')).toEqual({});
    });
  });
});

describe('controles y aplicación al cambiar de tema', () => {
  test('actualiza controles, atributos, variables y restablece solo el tema activo', () => {
    const prior = {
      document: globalThis.document,
      window: globalThis.window,
      localStorage: (globalThis as Record<string, unknown>).localStorage,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
      getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
    };
    const { data, storage } = memoryStorage();
    const handlers = new Map<string, () => void>();
    const dispatched: { type: string; detail?: unknown }[] = [];
    const listeners = new Map<string, ((event: any) => void)[]>();
    const windowMock = {
      addEventListener: (name: string, fn: (event: any) => void) => {
        listeners.set(name, [...(listeners.get(name) ?? []), fn]);
      },
      dispatchEvent: (event: any) => {
        dispatched.push({ type: event.type, detail: event.detail });
        for (const fn of listeners.get(event.type) ?? []) fn(event);
        return true;
      },
    };
    const rootProps = new Map<string, string>();
    const root = {
      dataset: { windowBackdrop: 'desktop' } as Record<string, string>,
      style: {
        setProperty: (key: string, value: string) => rootProps.set(key, value),
        removeProperty: (key: string) => rootProps.delete(key),
      },
    };
    const section = { hidden: true };
    const output = { textContent: '' };
    const slider = {
      value: '',
      attrs: new Map<string, string>(),
      setAttribute(name: string, value: string) { this.attrs.set(name, value); },
      addEventListener: (name: string, fn: () => void) => handlers.set(`slider:${name}`, fn),
    };
    const material = {
      value: '',
      addEventListener: (name: string, fn: () => void) => handlers.set(`material:${name}`, fn),
    };
    const extremeToggle = {
      attrs: new Map<string, string>(),
      setAttribute(name: string, value: string) { this.attrs.set(name, value); },
      addEventListener: (name: string, fn: () => void) => handlers.set(`extreme:${name}`, fn),
    };
    const badge = { textContent: '' };
    const resetButton = {
      addEventListener: (name: string, fn: () => void) => handlers.set(`reset:${name}`, fn),
    };
    const styleButtons = ['satin', 'translucent', 'arctic'].map((value) => {
      const caption = { textContent: '' };
      const attrs = new Map<string, string>();
      return {
        dataset: { glassOption: value },
        attrs,
        caption,
        setAttribute(name: string, attr: string) { attrs.set(name, attr); },
        querySelector: (selector: string) => selector === '[data-glass-caption]' ? caption : null,
        addEventListener: (name: string, fn: () => void) => handlers.set(`style:${value}:${name}`, fn),
      };
    });
    const nodes: Record<string, unknown> = {
      'desktop-glass-controls': section,
      'glass-transparency': slider,
      'glass-transparency-value': output,
      'glass-material': material,
      'glass-extreme-toggle': extremeToggle,
      'glass-badge': badge,
      'glass-reset': resetButton,
    };
    const themeRef = { current: 'macos' };
    const computed: Record<string, Record<string, string>> = {
      macos: { '--theme-glass-transparency-default': '0.6', '--window-material': 'popover' },
      oled: { '--theme-glass-transparency-default': '0.6', '--window-material': 'hud' },
      light: { '--theme-glass-transparency-default': '', '--window-material': '' },
      dark: { '--theme-glass-transparency-default': '', '--window-material': '' },
    };
    Object.assign(globalThis, {
      document: {
        documentElement: root,
        getElementById: (id: string) => nodes[id] ?? null,
        querySelectorAll: (selector: string) => selector === '[data-glass-option]' ? styleButtons : [],
      },
      localStorage: storage,
      getComputedStyle: () => ({
        getPropertyValue: (name: string) => computed[themeRef.current]?.[name] ?? '',
      }),
      window: windowMock,
      requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
      cancelAnimationFrame: () => {},
    });
    const changeTheme = (theme: string): void => {
      themeRef.current = theme;
      root.dataset.windowBackdrop = theme === 'light' || theme === 'dark' ? 'prism' : 'desktop';
      windowMock.dispatchEvent(new CustomEvent('wa-theme-preference', { detail: theme }));
    };
    try {
      let controller: GlassPreferencesController;
      controller = setupGlassPreferences({ getTheme: () => themeRef.current });
      expect(section.hidden).toBe(false);
      expect(slider.value).toBe('60');
      expect(output.textContent).toBe('60 %');
      expect(material.value).toBe('popover');
      expect(extremeToggle.attrs.get('aria-checked')).toBe('false');
      expect(badge.textContent).toBe('Cristal Translúcido');
      expect(root.dataset.glass).toBe('translucent');
      expect(root.dataset.glassExtreme).toBe('off');
      expect(rootProps.has('--glass-transparency')).toBe(false);
      expect(styleButtons.map((button) => button.attrs.get('aria-pressed'))).toEqual(['false', 'true', 'false']);
      expect(styleButtons.map((button) => button.caption.textContent)).toEqual(['Desenfoque suave', 'Activo', 'Alta claridad']);

      handlers.get('style:satin:click')?.();
      expect(root.dataset.glass).toBe('satin');
      expect(badge.textContent).toBe('Cristal Satinado');
      expect(styleButtons[0].attrs.get('aria-pressed')).toBe('true');
      expect(styleButtons[0].caption.textContent).toBe('Activo');
      expect(JSON.parse(data.get('glass-themes') ?? '{}').macos).toEqual({ style: 'satin' });
      expect(dispatched.some((event) => event.type === 'wa-glass-change')).toBe(true);

      slider.value = '42';
      handlers.get('slider:input')?.();
      expect(output.textContent).toBe('42 %');
      expect(rootProps.get('--glass-transparency')).toBe('0.42');
      expect(JSON.parse(data.get('glass-themes') ?? '{}').macos).toEqual({ style: 'satin', transparency: 42 });

      handlers.get('extreme:click')?.();
      expect(root.dataset.glassExtreme).toBe('on');
      expect(extremeToggle.attrs.get('aria-checked')).toBe('true');
      expect(JSON.parse(data.get('glass-themes') ?? '{}').macos.extreme).toBe(true);

      material.value = 'none';
      handlers.get('material:change')?.();
      expect(dispatched.at(-1)).toEqual({ type: 'wa-window-material', detail: 'none' });
      expect(JSON.parse(data.get('glass-themes') ?? '{}').macos.material).toBe('none');

      changeTheme('oled');
      expect(root.dataset.glass).toBe('translucent');
      expect(root.dataset.glassExtreme).toBe('off');
      expect(rootProps.has('--glass-transparency')).toBe(false);
      expect(slider.value).toBe('60');
      expect(output.textContent).toBe('60 %');
      expect(material.value).toBe('hud');
      expect(extremeToggle.attrs.get('aria-checked')).toBe('false');
      expect(badge.textContent).toBe('Cristal Translúcido');
      expect(styleButtons.map((button) => button.attrs.get('aria-pressed'))).toEqual(['false', 'true', 'false']);
      expect(data.get('glass-themes')).toContain('"macos":{"style":"satin","transparency":42,"extreme":true,"material":"none"}');

      changeTheme('macos');
      expect(slider.value).toBe('42');
      expect(output.textContent).toBe('42 %');
      expect(material.value).toBe('none');
      expect(extremeToggle.attrs.get('aria-checked')).toBe('true');
      expect(root.dataset.glass).toBe('satin');
      expect(root.dataset.glassExtreme).toBe('on');
      expect(rootProps.get('--glass-transparency')).toBe('0.42');
      expect(badge.textContent).toBe('Cristal Satinado');

      dispatched.length = 0;
      handlers.get('reset:click')?.();
      expect(getThemeGlassPreferences('macos')).toEqual({});
      expect(data.has('glass-themes')).toBe(false);
      expect(slider.value).toBe('60');
      expect(output.textContent).toBe('60 %');
      expect(material.value).toBe('popover');
      expect(extremeToggle.attrs.get('aria-checked')).toBe('false');
      expect(badge.textContent).toBe('Cristal Translúcido');
      expect(root.dataset.glass).toBe('translucent');
      expect(root.dataset.glassExtreme).toBe('off');
      expect(rootProps.has('--glass-transparency')).toBe(false);
      expect(dispatched).toContainEqual({ type: 'wa-window-material', detail: 'popover' });
      expect(dispatched.some((event) => event.type === 'wa-glass-change')).toBe(true);

      changeTheme('light');
      expect(section.hidden).toBe(true);
      expect(root.dataset.glass).toBe('translucent');
      handlers.get('style:satin:click')?.();
      expect(root.dataset.glass).toBe('satin');
      expect(badge.textContent).toBe('Cristal Satinado');
      expect(getThemeGlassPreferences('light')).toEqual({ style: 'satin' });
      expect(getThemeGlassPreferences('dark')).toEqual({});
      changeTheme('dark');
      expect(section.hidden).toBe(true);
      expect(root.dataset.glass).toBe('translucent');
      changeTheme('light');
      expect(root.dataset.glass).toBe('satin');
      expect(typeof controller.applyActiveTheme).toBe('function');
    } finally {
      Object.assign(globalThis, {
        document: prior.document,
        window: prior.window,
        requestAnimationFrame: prior.requestAnimationFrame,
        cancelAnimationFrame: prior.cancelAnimationFrame,
      });
      restoreGlobal('localStorage', prior.localStorage);
      restoreGlobal('getComputedStyle', prior.getComputedStyle);
    }
  });

  test('el botón «Restablecer este tema» está en la tarjeta y es un botón accesible por teclado', () => {
    const appearance = readFileSync('src/components/whatsapp/settings/SettingsAppearance.astro', 'utf8');
    expect(appearance).toContain('id="glass-reset"');
    expect(appearance).toContain('type="button"');
    expect(appearance).toContain('Restablecer este tema');
  });
});

describe('payload nativo al cambiar de tema (theme-init.js)', () => {
  test('envía material y transparencia efectivos de cada tema y restaura sus valores guardados', async () => {
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    const classes = new Set<string>();
    const root = {
      setAttribute: (key: string, value: string) => attrs.set(key, value),
      style: {
        setProperty: (key: string, value: string) => props.set(key, value),
        removeProperty: (key: string) => props.delete(key),
      },
      classList: {
        add: (value: string) => classes.add(value),
        contains: (value: string) => classes.has(value),
      },
    };
    const { storage } = memoryStorage({
      theme: 'oled',
      'glass-themes': JSON.stringify({
        oled: { style: 'arctic', transparency: 42, extreme: true, material: 'none' },
        macos: { style: 'satin' },
      }),
    });
    const events = new Map<string, (event?: any) => void>();
    const calls: { command: string; args: unknown }[] = [];
    const materialByTheme: Record<string, string> = {
      oled: 'hud', macos: 'popover', light: 'under-window',
    };
    const windowMock = {
      navigator: { userAgent: 'Mac OS X' },
      localStorage: storage,
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      getComputedStyle: () => ({
        getPropertyValue: (name: string) => {
          if (name === '--window-material') return materialByTheme[attrs.get('data-theme') ?? ''] ?? '';
          if (name === '--glass-transparency') return props.get('--glass-transparency') ?? '0.6';
          return '';
        },
      }),
      addEventListener: (name: string, handler: (event?: any) => void) => events.set(name, handler),
      __TAURI_INTERNALS__: {
        invoke: async (command: string, args: unknown) => { calls.push({ command, args }); },
      },
    };
    const documentMock = {
      documentElement: root,
      addEventListener: (name: string, handler: () => void) => events.set(name, handler),
    };
    new Function('window', 'document', initCode)(windowMock, documentMock);
    expect(attrs.get('data-theme')).toBe('oled');
    expect(attrs.get('data-glass')).toBe('arctic');
    expect(attrs.get('data-glass-extreme')).toBe('on');
    expect(props.get('--glass-transparency')).toBe('0.42');
    events.get('DOMContentLoaded')?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toContainEqual({ command: 'set_window_theme', args: { theme: 'dark' } });
    expect(calls.at(-1)).toEqual({
      command: 'set_window_material',
      args: { material: 'none', transparency: effectiveGlassTransparency(42, 'arctic') },
    });

    events.get('wa-theme-preference')?.({ detail: 'macos' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attrs.get('data-theme')).toBe('macos');
    expect(attrs.get('data-glass')).toBe('satin');
    expect(attrs.get('data-glass-extreme')).toBe('off');
    expect(props.has('--glass-transparency')).toBe(false);
    expect(calls.at(-1)).toEqual({
      command: 'set_window_material',
      args: { material: 'popover', transparency: effectiveGlassTransparency(60, 'satin') },
    });

    events.get('wa-theme-preference')?.({ detail: 'light' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attrs.get('data-theme')).toBe('light');
    expect(attrs.get('data-glass')).toBe('translucent');
    expect(calls).toContainEqual({ command: 'set_window_theme', args: { theme: 'light' } });
    expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'under-window' } });

    events.get('wa-theme-preference')?.({ detail: 'oled' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attrs.get('data-glass')).toBe('arctic');
    expect(calls.at(-1)).toEqual({
      command: 'set_window_material',
      args: { material: 'none', transparency: effectiveGlassTransparency(42, 'arctic') },
    });
  });

  test('«Sistema» migra las preferencias globales al tema efectivo y aplica sus valores por defecto', () => {
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    const { data, storage } = memoryStorage({
      theme: 'system',
      glass: 'satin',
      'glass-material': 'hud',
    });
    const root = {
      setAttribute: (key: string, value: string) => attrs.set(key, value),
      style: {
        setProperty: (key: string, value: string) => props.set(key, value),
        removeProperty: (key: string) => props.delete(key),
      },
    };
    const windowMock = {
      localStorage: storage,
      matchMedia: () => ({ matches: true, addEventListener() {} }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
    };
    const documentMock = { documentElement: root };
    new Function('window', 'document', initCode)(windowMock, documentMock);
    expect(attrs.get('data-theme')).toBe('dark');
    expect(attrs.get('data-scheme')).toBe('dark');
    expect(attrs.get('data-glass')).toBe('satin');
    expect(attrs.get('data-glass-extreme')).toBe('off');
    expect(props.has('--glass-transparency')).toBe(false);
    expect(JSON.parse(data.get('glass-themes') ?? '{}')).toEqual({
      dark: { style: 'satin', material: 'hud' },
    });
    expect(data.has('glass')).toBe(false);
    expect(data.has('glass-material')).toBe(false);
  });
});
