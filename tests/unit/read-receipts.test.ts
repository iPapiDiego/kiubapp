import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  READ_RECEIPTS_CHANGE_EVENT,
  READ_RECEIPTS_STORAGE_KEY,
  parseReadReceipts,
  publishReadReceipts,
  readReadReceipts,
  subscribeReadReceipts,
  visibleReceiptStatus,
  writeReadReceipts,
} from '../../src/scripts/receipts-preference';
import {
  READ_RECEIPTS_STORAGE_KEY as SETTINGS_RECEIPTS_KEY,
  parseReadReceipts as parseSettingsReadReceipts,
} from '../../src/scripts/settings';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

function installWindow(): { store: Map<string, string> } {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<EventListener>>();
  const fakeWindow = {
    addEventListener(type: string, listener: EventListener): void {
      const set = listeners.get(type) ?? new Set<EventListener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: EventListener): void {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event: Event): boolean {
      listeners.get(event.type)?.forEach((listener) => listener(event));
      return true;
    },
  };
  const fakeStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  const target = globalThis as unknown as Record<string, unknown>;
  const previousWindow = target.window;
  const previousStorage = target.localStorage;
  target.window = fakeWindow;
  target.localStorage = fakeStorage;
  restore = () => {
    target.window = previousWindow;
    target.localStorage = previousStorage;
  };
  return { store };
}

describe('confirmaciones de lectura (preferencia local)', () => {
  test('activadas por defecto, solo se desactivan con "off"', () => {
    expect(READ_RECEIPTS_STORAGE_KEY).toBe('read-receipts');
    expect(SETTINGS_RECEIPTS_KEY).toBe(READ_RECEIPTS_STORAGE_KEY);
    expect(parseReadReceipts(null)).toBe(true);
    expect(parseReadReceipts('on')).toBe(true);
    expect(parseReadReceipts('off')).toBe(false);
    expect(parseSettingsReadReceipts('off')).toBe(false);
  });

  test('desactivadas, "read" se muestra como "delivered" sin distinguir lo leído', () => {
    const statuses = ['pending', 'sent', 'delivered', 'read', 'failed', null] as const;
    expect(visibleReceiptStatus('read', true)).toBe('read');
    expect(visibleReceiptStatus('read', false)).toBe('delivered');
    for (const status of statuses) {
      if (status === 'read') continue;
      expect(visibleReceiptStatus(status, true)).toBe(status);
      expect(visibleReceiptStatus(status, false)).toBe(status);
    }
  });

  test('persiste "on"/"off" y notifica a los componentes suscritos', () => {
    const { store } = installWindow();
    expect(readReadReceipts()).toBe(true);
    const seen: boolean[] = [];
    const unsubscribe = subscribeReadReceipts((enabled) => seen.push(enabled));
    expect(seen).toEqual([true]);

    writeReadReceipts(false);
    expect(store.get(READ_RECEIPTS_STORAGE_KEY)).toBe('off');
    expect(readReadReceipts()).toBe(false);
    publishReadReceipts(false);
    expect(seen).toEqual([true, false]);

    unsubscribe();
    publishReadReceipts(true);
    expect(seen).toEqual([true, false]);
    expect(READ_RECEIPTS_CHANGE_EVENT).toBe('wa-read-receipts-preference');
  });

  test('Ajustes ofrece el interruptor activo con el texto nuevo', () => {
    const appearance = read('src/components/whatsapp/settings/SettingsAppearance.astro');
    expect(appearance).toContain('Muestra el doble check de color cuando leen tus mensajes');
    expect(appearance).not.toContain('doble check verde');
    const toggle = appearance.match(/<Toggle\s+id="receipts-toggle"[^>]*\/>/)?.[0] ?? '';
    expect(toggle).toContain('label="Confirmaciones de lectura"');
    expect(toggle).toContain('checked');
    expect(toggle).not.toContain('disabled');
    expect(toggle).not.toContain('soon');
  });

  test('las burbujas, notas de voz y filas usan los tokens de tick y leído', () => {
    for (const file of [
      'src/components/whatsapp/conversation/MessageBubble.svelte',
      'src/components/whatsapp/conversation/AudioMedia.svelte',
      'src/components/whatsapp/ChatRow.svelte',
    ]) {
      const source = read(file);
      expect(source).toContain('visibleReceiptStatus');
      expect(source).toContain('text-read');
      expect(source).toContain('text-tick');
      expect(source).toContain("read: 'Leído'");
      expect(source).toContain("delivered: 'Entregado'");
      expect(source).toContain('label={STATUS_LABEL[');
    }
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(bubble).not.toContain('text-on-secondary-container/80');
    const audio = read('src/components/whatsapp/conversation/AudioMedia.svelte');
    expect(audio).not.toContain("statusKind === 'done_all' ? 'text-primary'");
  });

  test('los tokens nuevos existen en claro y oscuro y mantienen contraste AA', () => {
    // Los tokens pueden vivir en global.css o en los CSS de tema por archivo.
    const themeDir = join(root, 'src/styles/themes');
    const files = [
      'src/styles/global.css',
      ...(existsSync(themeDir)
        ? readdirSync(themeDir)
            .filter((name) => name.endsWith('.css'))
            .map((name) => `src/styles/themes/${name}`)
        : []),
    ];
    const css = files.map(read).join('\n');
    const values = (token: 'tick' | 'read'): string[] => [
      ...new Set([...css.matchAll(new RegExp(`--color-${token}:\\s*(#[0-9a-fA-F]{6})`, 'g'))].map(
        (match) => match[1]!.toLowerCase(),
      )),
    ];
    expect(values('tick')).toEqual(expect.arrayContaining(['#54615f', '#a8b3ad']));
    expect(values('read')).toEqual(expect.arrayContaining(['#0f5fae', '#6cc7ff']));
    const value = (theme: 'light' | 'dark', token: 'tick' | 'read'): string =>
      theme === 'light'
        ? (token === 'tick' ? '#54615f' : '#0f5fae')
        : (token === 'tick' ? '#a8b3ad' : '#6cc7ff');
    const luminance = (hex: string): number => {
      const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
      const linear = channels.map((value) =>
        value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
    };
    const contrast = (a: string, b: string): number => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (high! + 0.05) / (low! + 0.05);
    };
    const mix = (front: string, back: string, alpha: number): string => {
      const channel = (offset: number): string => {
        const fg = parseInt(front.slice(offset, offset + 2), 16);
        const bg = parseInt(back.slice(offset, offset + 2), 16);
        return Math.round(fg * alpha + bg * (1 - alpha)).toString(16).padStart(2, '0');
      };
      return `#${channel(1)}${channel(3)}${channel(5)}`;
    };
    const cases = [
      { theme: 'light' as const, bubble: '#c5eccc', behind: '#d6e6da' },
      { theme: 'dark' as const, bubble: '#2c4e36', behind: '#262b26' },
    ];
    for (const item of cases) {
      const surface = mix(item.bubble, item.behind, 0.75);
      for (const token of ['tick', 'read'] as const) {
        expect(contrast(value(item.theme, token), surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
