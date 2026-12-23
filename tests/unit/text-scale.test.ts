import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  CHAT_ROW_HEIGHT,
  computeVirtualWindow,
} from '../../src/scripts/chats-logic';
import {
  DEFAULT_TEXT_SCALE,
  TEXT_SCALE_CHANGE_EVENT,
  TEXT_SCALE_OPTIONS,
  TEXT_SCALE_STORAGE_KEY,
  applyTextScale,
  chatRowHeight,
  parseTextScale,
  readTextScale,
  setupTextScalePreference,
  textScaleFactor,
  writeTextScale,
} from '../../src/scripts/text-scale';

const initCode = readFileSync('public/theme-init.js', 'utf8');
const scaleCss = readFileSync('src/styles/app-text-scale.css', 'utf8');
const chatListPane = readFileSync('src/components/whatsapp/ChatListPane.svelte', 'utf8');
const archivedPane = readFileSync('src/components/whatsapp/ArchivedPane.svelte', 'utf8');

function withLocalStorage<T>(values: Record<string, string | null>, run: () => T): T {
  const data = new Map(Object.entries(values));
  const prior = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  try {
    return run();
  } finally {
    (globalThis as Record<string, unknown>).localStorage = prior;
  }
}

function applyThemeInit(stored: Record<string, string | null>): Map<string, string> {
  const attrs = new Map<string, string>();
  const window = {
    localStorage: { getItem: (key: string) => stored[key] ?? null },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  };
  const document = {
    documentElement: { setAttribute: (key: string, value: string) => attrs.set(key, value) },
  };
  new Function('window', 'document', initCode)(window, document);
  return attrs;
}

describe('preferencia de tamaño del texto', () => {
  test('valida el valor guardado y usa Normal por defecto', () => {
    expect(parseTextScale('small')).toBe('small');
    expect(parseTextScale('normal')).toBe('normal');
    expect(parseTextScale('large')).toBe('large');
    expect(parseTextScale('xlarge')).toBe('xlarge');
    expect(parseTextScale('enorme')).toBe(DEFAULT_TEXT_SCALE);
    expect(parseTextScale('')).toBe('normal');
    expect(parseTextScale(null)).toBe('normal');
    expect(TEXT_SCALE_STORAGE_KEY).toBe('text-scale');
    expect(TEXT_SCALE_OPTIONS.map((option) => option.label)).toEqual([
      'Pequeño', 'Normal', 'Grande', 'Muy grande',
    ]);
    expect(textScaleFactor('normal')).toBe(1);
    expect(TEXT_SCALE_OPTIONS[0]?.scale).toBeLessThan(1);
    expect(TEXT_SCALE_OPTIONS.at(-1)?.scale).toBeGreaterThan(1);
  });

  test('guarda la preferencia, la valida al leer y la aplica avisando del cambio', () => {
    withLocalStorage({}, () => {
      expect(readTextScale()).toBe('normal');
      writeTextScale('large');
      expect(readTextScale()).toBe('large');
      writeTextScale('inventado' as never);
      expect(readTextScale()).toBe('normal');
    });
    const dataset: Record<string, string> = {};
    const events: string[] = [];
    const priorDocument = (globalThis as Record<string, unknown>).document;
    const priorWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).document = { documentElement: { dataset } };
    (globalThis as Record<string, unknown>).window = {
      dispatchEvent: (event: CustomEvent) => { events.push(`${event.type}:${event.detail}`); return true; },
    };
    try {
      applyTextScale('xlarge');
      expect(dataset.textScale).toBe('xlarge');
      expect(events).toContain(`${TEXT_SCALE_CHANGE_EVENT}:xlarge`);
      applyTextScale('invalido' as never);
      expect(dataset.textScale).toBe('normal');
    } finally {
      (globalThis as Record<string, unknown>).document = priorDocument;
      (globalThis as Record<string, unknown>).window = priorWindow;
    }
  });

  test('theme-init.js aplica el tamaño antes de pintar y corrige valores inválidos', () => {
    expect(applyThemeInit({ 'text-scale': 'large' }).get('data-text-scale')).toBe('large');
    expect(applyThemeInit({ 'text-scale': 'gigante' }).get('data-text-scale')).toBe('normal');
    expect(applyThemeInit({}).get('data-text-scale')).toBe('normal');
  });

  test('los botones de Ajustes guardan y aplican el tamaño elegido', () => {
    const stored = new Map<string, string>([['text-scale', 'raro']]);
    const attrs = new Map<string, string>();
    const listeners = new Map<string, () => void>();
    const button = {
      dataset: { textScaleOption: 'large' },
      setAttribute: (key: string, value: string) => attrs.set(`large:${key}`, value),
      addEventListener: (type: string, listener: () => void) => {
        if (type === 'click') listeners.set('click', listener);
      },
    };
    const prior = {
      document: (globalThis as Record<string, unknown>).document,
      window: (globalThis as Record<string, unknown>).window,
      localStorage: (globalThis as Record<string, unknown>).localStorage,
    };
    const root = { dataset: {} as Record<string, string>, setAttribute() {} };
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
    };
    (globalThis as Record<string, unknown>).document = {
      documentElement: root,
      querySelectorAll: () => [button],
    };
    (globalThis as Record<string, unknown>).window = { dispatchEvent: () => true };
    try {
      setupTextScalePreference();
      expect(stored.get('text-scale')).toBe('normal');
      expect(root.dataset.textScale).toBe('normal');
      expect(attrs.get('large:aria-pressed')).toBe('false');
      listeners.get('click')?.();
      expect(stored.get('text-scale')).toBe('large');
      expect(root.dataset.textScale).toBe('large');
      expect(attrs.get('large:aria-pressed')).toBe('true');
    } finally {
      (globalThis as Record<string, unknown>).document = prior.document;
      (globalThis as Record<string, unknown>).window = prior.window;
      (globalThis as Record<string, unknown>).localStorage = prior.localStorage;
    }
  });
});

describe('altura de fila coherente con la lista virtual', () => {
  test('la altura base coincide con Normal y con la lista virtual explícita', () => {
    expect(chatRowHeight('normal')).toBe(CHAT_ROW_HEIGHT);
    expect(CHAT_ROW_HEIGHT).toBe(64);
    const win = computeVirtualWindow({
      scrollTop: 0,
      viewportHeight: 800,
      count: 10,
      rowHeight: CHAT_ROW_HEIGHT,
      overscan: 2,
    });
    expect(win.totalHeight).toBe(640);
    expect(computeVirtualWindow({
      scrollTop: 64,
      viewportHeight: 128,
      count: 10,
      rowHeight: CHAT_ROW_HEIGHT,
      overscan: 0,
    })).toEqual({ start: 1, end: 3, offsetTop: 64, totalHeight: 640 });
  });

  test('cada tamaño declara en CSS la misma escala y altura que usa la lista virtual', () => {
    for (const option of TEXT_SCALE_OPTIONS) {
      const block = scaleCss.match(
        new RegExp(`html\\[data-text-scale='${option.id}'\\]\\s*\\{([^}]*)\\}`),
      )?.[1] ?? '';
      expect(block).toContain(`--app-text-scale: ${option.scale};`);
      expect(block).toContain(`--chat-row-height: ${option.rowHeight}px;`);
      expect(chatRowHeight(option.id)).toBe(option.rowHeight);
    }
    expect(scaleCss).toContain('--app-text-scale');
    expect(chatListPane).toContain('computeVirtualWindow');
    expect(chatListPane).toContain('rowHeight');
    expect(chatListPane).toContain('chatRowHeight');
    expect(archivedPane).toContain('chatRowHeight');
    expect(archivedPane).toContain('rowHeight');
  });
});
