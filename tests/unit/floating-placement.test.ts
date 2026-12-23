import { describe, expect, test } from 'bun:test';
import {
  placeAtPoint, placeFloatingBar, placeNearAnchor, type Box,
} from '../../src/scripts/floating-placement';

const bounds = { left: 0, top: 0, right: 900, bottom: 600 };
const box = (left: number, top: number, right: number, bottom: number): Box => ({
  left, top, right, bottom,
});

describe('colocación de capas flotantes', () => {
  test('menú contextual junto al cursor sin salirse', () => {
    expect(placeAtPoint({ x: 100, y: 100 }, { width: 224, height: 180 }, bounds))
      .toEqual({ left: 100, top: 100 });
    expect(placeAtPoint({ x: 880, y: 590 }, { width: 224, height: 180 }, bounds))
      .toEqual({ left: 668, top: 412 });
    expect(placeAtPoint({ x: -20, y: -5 }, { width: 224, height: 180 }, bounds))
      .toEqual({ left: 8, top: 8 });
  });

  test('selector debajo si cabe, encima si no y alineado al ancla', () => {
    const anchor = box(40, 80, 240, 120);
    expect(placeNearAnchor(anchor, { width: 320, height: 200 }, bounds, { gap: 8 }))
      .toEqual({ left: 40, top: 128 });
    const low = box(600, 500, 880, 560);
    expect(placeNearAnchor(low, { width: 320, height: 200 }, bounds, { align: 'end', gap: 8 }))
      .toEqual({ left: 560, top: 292 });
    expect(placeNearAnchor(low, { width: 320, height: 500 }, bounds, { gap: 8 }))
      .toEqual({ left: 572, top: 92 });
  });

  test('cápsula pegada al lado de la burbuja', () => {
    const bubble = box(40, 100, 240, 140);
    expect(placeFloatingBar({
      bubble, bounds, size: { width: 92, height: 36 }, side: 'right', gap: 6,
    })).toEqual({ left: 246, top: 100, placement: 'side' });
    expect(placeFloatingBar({
      bubble: box(500, 100, 880, 140), bounds, size: { width: 92, height: 36 }, side: 'left', gap: 6,
    })).toEqual({ left: 402, top: 100, placement: 'side' });
  });

  test('burbuja ancha: pasa encima, debajo o dentro del panel sin salirse', () => {
    const wide = box(24, 80, 876, 120);
    const size = { width: 92, height: 36 };
    expect(placeFloatingBar({ bubble: wide, bounds, size, side: 'left' }))
      .toEqual({ left: 24, top: 36, placement: 'above' });
    const topWide = box(24, 12, 876, 52);
    expect(placeFloatingBar({ bubble: topWide, bounds, size, side: 'left' }))
      .toEqual({ left: 24, top: 60, placement: 'below' });
    const tall = box(24, 8, 876, 592);
    const inside = placeFloatingBar({ bubble: tall, bounds, size, side: 'right' });
    expect(inside.placement).toBe('overlay');
    expect(inside.left).toBeGreaterThanOrEqual(8);
    expect(inside.left + size.width).toBeLessThanOrEqual(892);
    expect(inside.top).toBeGreaterThanOrEqual(8);
    expect(inside.top + size.height).toBeLessThanOrEqual(592);
  });
});
