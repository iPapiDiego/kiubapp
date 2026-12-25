import { describe, expect, test } from 'bun:test';
import { formatStats, percentile, summarize } from '../../src/scripts/linux-perf/metrics';
import { parseButtonLayout } from '../../src/scripts/linux-titlebar';

describe('Linux: barra propia', () => {
  test('respeta el lado y el orden de gtk-decoration-layout', () => {
    expect(parseButtonLayout('icon:minimize,maximize,close')).toEqual({ left: [], right: ['minimize', 'maximize', 'close'] });
    expect(parseButtonLayout('close,minimize:')).toEqual({ left: ['close', 'minimize'], right: [] });
  });

  test('sin botón de cerrar usa los tres de siempre', () => {
    expect(parseButtonLayout('')).toEqual({ left: [], right: ['minimize', 'maximize', 'close'] });
  });
});

describe('Linux: prueba de rendimiento', () => {
  test('mediana, p95 y fotogramas perdidos', () => {
    const samples = [16, 16, 16, 50].map((total) => ({ total, js: 4 }));
    const stats = summarize(samples, 16.6);
    expect(stats).toMatchObject({ frames: 4, medianMs: 16, p95Ms: 50, lost: 2, jsMs: 4, paintMs: 12 });
    expect(formatStats('Lista', stats)).toContain('perdidos 2/6');
    expect(percentile([], 0.5)).toBe(0);
  });
});
