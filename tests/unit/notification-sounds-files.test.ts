import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RATE, render, SOUNDS, wav } from '../../scripts/sounds/generate';

const file = (name: string) => readFileSync(join(import.meta.dir, `../../src-tauri/resources/sounds/${name}.wav`));

describe('sonidos propios', () => {
  test('los archivos son exactamente lo que genera el script', () => {
    for (const name of Object.keys(SOUNDS)) expect(Buffer.from(wav(render(name))).equals(file(name))).toBe(true);
  });

  test('son cortos, sin saturar, audibles y sin clics', () => {
    for (const name of Object.keys(SOUNDS)) {
      const samples = render(name);
      const seconds = samples.length / RATE;
      expect(seconds).toBeGreaterThan(0.4);
      expect(seconds).toBeLessThanOrEqual(3);
      const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
      expect(peak).toBeGreaterThanOrEqual(16383);
      expect(peak).toBeLessThanOrEqual(16384);
      const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length) / 32767;
      expect(20 * Math.log10(rms)).toBeGreaterThan(-30);
      expect(Math.abs(samples[0]!)).toBeLessThan(2);
      expect(Math.abs(samples.at(-1)!)).toBeLessThan(2);
      // Un clic es un salto entre muestras seguidas mucho mayor que el de la onda.
      let step = 0;
      for (let i = 1; i < samples.length; i++) step = Math.max(step, Math.abs(samples[i]! - samples[i - 1]!));
      expect(step).toBeLessThan(peak * 0.6);
    }
  });
});
