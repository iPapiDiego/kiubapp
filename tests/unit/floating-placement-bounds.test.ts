import { describe, expect, test } from 'bun:test';
import {
  fitsInsideBounds, resolveLayerBounds, type Box,
} from '../../src/scripts/floating-placement';

const viewport: Box = { left: 0, top: 0, right: 1200, bottom: 800 };
const log: Box = { left: 400, top: 108, right: 1200, bottom: 734 };

describe('límites de capas flotantes', () => {
  test('detecta si la capa cabe entera con margen', () => {
    expect(fitsInsideBounds({ width: 200, height: 40 }, log)).toBe(true);
    expect(fitsInsideBounds({ width: 200, height: 40 }, { ...log, top: 700 })).toBe(false);
    expect(fitsInsideBounds({ width: 200, height: 40 }, { ...log, right: 500 })).toBe(false);
  });

  test('prefiere el área visible de mensajes y cae al viewport si no cabe', () => {
    expect(resolveLayerBounds({ width: 200, height: 40 }, log, viewport)).toEqual(log);
    const tiny: Box = { left: 400, top: 100, right: 1200, bottom: 130 };
    expect(resolveLayerBounds({ width: 200, height: 40 }, tiny, viewport)).toEqual(viewport);
    expect(resolveLayerBounds({ width: 200, height: 40 }, log, viewport, 24)).toEqual(log);
  });
});
