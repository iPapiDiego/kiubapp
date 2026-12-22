import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as tauriApi from '../../src/lib/tauri';
import type { StorageUsage } from '../../src/types';
import {
  DEFAULT_STORAGE_LIMIT,
  DEMO_STORAGE_USAGE,
  formatStorageBytes,
  sanitizeStorageUsage,
  storageClearedMessage,
  storageConfirmText,
  storageView,
} from '../../src/scripts/storage-usage';

const MIB = 1024 * 1024;
const emptyUsage: StorageUsage = {
  usedBytes: 0,
  limitBytes: DEFAULT_STORAGE_LIMIT,
  photosBytes: 0,
  videosBytes: 0,
  audiosBytes: 0,
  documentsBytes: 0,
  othersBytes: 0,
  chatsSessionBytes: 86 * MIB,
};

describe('formato de cantidades de almacenamiento', () => {
  test('usa coma decimal y unidades binarias en español', () => {
    expect(formatStorageBytes(0)).toBe('0 B');
    expect(formatStorageBytes(-5)).toBe('0 B');
    expect(formatStorageBytes(Number.NaN)).toBe('0 B');
    expect(formatStorageBytes(1023)).toBe('1023 B');
    expect(formatStorageBytes(1024)).toBe('1 KB');
    expect(formatStorageBytes(1536)).toBe('1,5 KB');
    expect(formatStorageBytes(86 * MIB)).toBe('86 MB');
    expect(formatStorageBytes(1200 * MIB)).toBe('1,2 GB');
    expect(formatStorageBytes(10 * 1024 * MIB)).toBe('10 GB');
    expect(formatStorageBytes(2 * 1024 * 1024 * MIB)).toBe('2 TB');
  });

  test('la demo usa 1,2 GB de 10 GB con desglose coherente', () => {
    const demo = DEMO_STORAGE_USAGE;
    expect(formatStorageBytes(demo.usedBytes)).toBe('1,2 GB');
    expect(formatStorageBytes(demo.limitBytes)).toBe('10 GB');
    expect(demo.limitBytes).toBe(10 * 1024 * 1024 * 1024);
    expect(
      demo.photosBytes +
        demo.videosBytes +
        demo.audiosBytes +
        demo.documentsBytes +
        demo.othersBytes,
    ).toBe(demo.usedBytes);
    expect(demo.chatsSessionBytes).toBeGreaterThan(0);
  });
});

describe('estados de Almacenamiento', () => {
  test('calculando, error y vacía desactivan el botón', () => {
    const loading = storageView(null, 'loading');
    expect(loading.state).toBe('loading');
    expect(loading.summary).toBe('Calculando…');
    expect(loading.canClear).toBe(false);
    expect(loading.buttonLabel).toBe('Borrar caché');

    const error = storageView(null, 'error');
    expect(error.state).toBe('error');
    expect(error.summary).toBe('Uso no disponible');
    expect(error.canClear).toBe(false);
    expect(error.chatsLabel).toBe('Chats y sesión: —');

    const empty = storageView(emptyUsage, 'ready');
    expect(empty.state).toBe('empty');
    expect(empty.summary).toBe('0 B de 10 GB');
    expect(empty.buttonLabel).toBe('Borrar caché');
    expect(empty.chatsLabel).toBe('Chats y sesión: 86 MB');
    expect(empty.canClear).toBe(false);
    expect(empty.percent).toBe(0);
    expect(empty.segments.every((segment) => segment.text === '0 B')).toBe(true);
  });

  test('listo muestra cantidad, límite, desglose y botón con la cantidad', () => {
    const view = storageView(DEMO_STORAGE_USAGE, 'ready');
    expect(view.state).toBe('ready');
    expect(view.summary).toBe('1,2 GB de 10 GB');
    expect(view.buttonLabel).toBe('Borrar caché (1,2 GB)');
    expect(view.chatsLabel).toBe('Chats y sesión: 86 MB');
    expect(view.canClear).toBe(true);
    expect(view.percent).toBeGreaterThan(11);
    expect(view.percent).toBeLessThan(12);
    expect(view.segments.map((segment) => [segment.id, segment.label, segment.text])).toEqual([
      ['photos', 'Fotos', '720 MB'],
      ['videos', 'Vídeos', '340 MB'],
      ['audios', 'Audios', '90 MB'],
      ['documents', 'Documentos', '40 MB'],
      ['others', 'Otros (stickers)', '10 MB'],
    ]);
    expect(view.segments.reduce((sum, segment) => sum + segment.share, 0)).toBeCloseTo(1, 5);
    const busy = storageView(DEMO_STORAGE_USAGE, 'ready', true);
    expect(busy.buttonLabel).toBe('Borrando…');
    expect(busy.canClear).toBe(false);
  });

  test('valida respuestas corruptas del comando nativo', () => {
    expect(sanitizeStorageUsage(DEMO_STORAGE_USAGE)).toEqual(DEMO_STORAGE_USAGE);
    expect(() => sanitizeStorageUsage(null)).toThrow();
    expect(() => sanitizeStorageUsage({ limitBytes: 0, usedBytes: 1 })).toThrow();
    expect(() =>
      sanitizeStorageUsage({ limitBytes: 100, usedBytes: 10, photosBytes: -5 }),
    ).toThrow();
  });

  test('mensajes de confirmación y resultado incluyen la cantidad', () => {
    expect(storageConfirmText(DEMO_STORAGE_USAGE)).toContain('1,2 GB');
    expect(storageConfirmText(DEMO_STORAGE_USAGE)).toContain('No se eliminarán tus chats');
    expect(storageClearedMessage(1200 * MIB)).toBe('Se liberaron 1,2 GB.');
    expect(storageClearedMessage(0)).toBe('Se liberaron 0 B.');
  });
});

describe('wrapper y marcado accesible de Almacenamiento', () => {
  test('expone el wrapper tipado storageUsage', () => {
    expect(typeof tauriApi.storageUsage).toBe('function');
  });

  test('la sección incluye barra accesible, leyenda textual y confirmación', () => {
    const storage = readFileSync(
      new URL('../../src/components/whatsapp/settings/SettingsStorage.astro', import.meta.url),
      'utf8',
    );
    expect(storage).toContain('title="Caché"');
    expect(storage).not.toContain('Los chats y la sesión no se borran');
    expect(storage).toContain('role="progressbar"');
    expect(storage).toContain('aria-valuetext="Calculando uso de la caché"');
    expect(storage).toContain('id="storage-retry"');
    expect(storage).toContain('Reintentar');
    expect(storage).toContain('Otros (stickers)');
    expect(storage).toContain('Chats y sesión:');
    expect(storage).toContain('id="storage-confirm-dialog"');
    expect(storage).toContain('Borrar la caché no elimina tus chats ni cierra la sesión');
    expect(storage).toContain('las fotos se vuelven a descargar');
    expect(storage).toContain('var(--color-storage-photos');
    expect(storage).toContain('var(--color-storage-videos');
    expect(storage).toContain('var(--color-storage-audios');
    expect(storage).toContain('var(--color-storage-documents');
    expect(storage).toContain('var(--color-storage-others');
    expect(storage).toContain('gap: 2px');
    expect(storage).toContain('min-width: 3px');
  });

  test('los cinco colores del desglose contrastan y se separan en los 7 temas', () => {
    const themes = [
      'light',
      'dark',
      'oled',
      'grafito-oscuro',
      'cristal-oscuro',
      'cristal-puro',
      'macos',
    ];
    const keys = ['photos', 'videos', 'audios', 'documents', 'others'];
    const cssVar = (css: string, name: string): string => {
      const match = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
      if (!match?.[1]) throw new Error(`missing ${name}`);
      return match[1];
    };
    const rgb = (hex: string): [number, number, number] => [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
    ];
    const linear = (value: number): number => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (hex: string): number => {
      const [r, g, b] = rgb(hex);
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    };
    const contrast = (a: string, b: string): number => {
      const one = luminance(a);
      const two = luminance(b);
      return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
    };
    const matrices: Record<string, number[][]> = {
      protan: [
        [0.56667, 0.43333, 0],
        [0.55833, 0.44167, 0],
        [0, 0.24167, 0.75833],
      ],
      deutan: [
        [0.625, 0.375, 0],
        [0.7, 0.3, 0],
        [0, 0.3, 0.7],
      ],
      tritan: [
        [0.95, 0.05, 0],
        [0, 0.43333, 0.56667],
        [0, 0.475, 0.525],
      ],
    };
    const simulate = (color: [number, number, number], matrix: number[][]): number[] =>
      matrix.map((row) => row[0]! * color[0] + row[1]! * color[1] + row[2]! * color[2]);
    const minDistance = (colors: number[][]): number => {
      let min = Infinity;
      for (let i = 0; i < colors.length; i += 1) {
        for (let j = i + 1; j < colors.length; j += 1) {
          const distance = Math.hypot(
            colors[i]![0]! - colors[j]![0]!,
            colors[i]![1]! - colors[j]![1]!,
            colors[i]![2]! - colors[j]![2]!,
          );
          min = Math.min(min, distance);
        }
      }
      return min;
    };
    for (const theme of themes) {
      const css = readFileSync(
        new URL(`../../src/styles/themes/${theme}.css`, import.meta.url),
        'utf8',
      );
      const background = cssVar(css, '--color-surface-container-high');
      const colors = keys.map((key) => cssVar(css, `--color-storage-${key}`));
      expect(new Set(colors).size).toBe(5);
      for (const color of colors) {
        expect(contrast(color, background)).toBeGreaterThanOrEqual(3);
      }
      const channels = colors.map((color) => rgb(color));
      expect(minDistance(channels)).toBeGreaterThan(40);
      for (const matrix of Object.values(matrices)) {
        expect(minDistance(channels.map((color) => simulate(color, matrix)))).toBeGreaterThan(25);
      }
    }
  });
});
