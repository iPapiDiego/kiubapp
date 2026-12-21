import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { effectiveGlassTransparency, nativeGlassAlpha } from '../../src/scripts/glass-preferences';

test('curvas del cristal acotadas, monótonas y con extremos exactos', () => {
  expect(nativeGlassAlpha(-10)).toBe(1);
  expect(nativeGlassAlpha(0)).toBe(1);
  expect(nativeGlassAlpha(25)).toBe(1);
  expect(nativeGlassAlpha(100)).toBe(0);
  expect(nativeGlassAlpha(120)).toBe(0);
  for (const style of ['translucent', 'satin', 'arctic']) {
    expect(effectiveGlassTransparency(100, style)).toBe(100);
    for (let n = 0; n < 100; n++) {
      expect(effectiveGlassTransparency(n, style)).toBeLessThanOrEqual(effectiveGlassTransparency(n + 1, style));
      expect(nativeGlassAlpha(n)).toBeGreaterThanOrEqual(nativeGlassAlpha(n + 1));
    }
  }
  expect(effectiveGlassTransparency(60, 'satin')).toBe(48);
  expect(effectiveGlassTransparency(60, 'arctic')).toBe(72);
  expect(effectiveGlassTransparency(-20, 'satin')).toBe(0);
  expect(effectiveGlassTransparency(120, 'arctic')).toBe(100);
});

test('arrastre agrupa cambios a 30/s, conserva el último valor y restaura temas sólidos', async () => {
  const init = readFileSync('public/theme-init.js', 'utf8');
  const events = new Map<string, (event?: any) => void>();
  const frames: ((time: number) => void)[] = [];
  const calls: {command: string; args: any}[] = [];
  const saved: Record<string, string> = { theme: 'macos', glass: 'translucent' };
  let transparency = '0.6';
  const root = { setAttribute() {}, classList: { add() {}, contains: () => true } };
  const win = {
    navigator: { userAgent: 'Mac' }, localStorage: { getItem: (key: string) => saved[key] ?? null },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: (key: string) => key === '--glass-transparency' ? transparency : 'sidebar' }),
    addEventListener: (name: string, fn: (event?: any) => void) => events.set(name, fn),
    requestAnimationFrame: (fn: (time: number) => void) => { frames.push(fn); },
    __TAURI_INTERNALS__: { invoke: async (command: string, args: any) => { calls.push({command, args}); } },
  };
  const doc = { documentElement: root, addEventListener: (name: string, fn: () => void) => events.set(name, fn) };
  new Function('window', 'document', init)(win, doc);
  events.get('DOMContentLoaded')?.();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(calls.at(-1)?.args).toEqual({ material: 'sidebar', transparency: 60 });
  transparency = '0.7';
  events.get('wa-glass-change')?.();
  events.get('wa-glass-change')?.();
  expect(frames).toHaveLength(1);
  frames.shift()?.(0);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(calls.at(-1)?.args.transparency).toBe(70);
  transparency = '0.8';
  events.get('wa-glass-change')?.();
  frames.shift()?.(16);
  expect(frames).toHaveLength(1);
  transparency = '0.9';
  frames.shift()?.(34);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(calls.at(-1)?.args.transparency).toBe(90);
  events.get('wa-theme-preference')?.({detail: 'light'});
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(calls.at(-1)?.args).toEqual({ material: 'sidebar' });
});
