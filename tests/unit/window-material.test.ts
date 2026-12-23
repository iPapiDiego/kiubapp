import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const init = readFileSync('public/theme-init.js', 'utf8');

test('macOS sincroniza el token CSS tras cargar y al cambiar de tema', async () => {
  const calls: { command: string; args: unknown }[] = [];
  const events = new Map<string, (event?: any) => void>();
  const attrs: Record<string, string> = {};
  const classes = new Set<string>();
  let material = 'none';
  const root = {
    setAttribute: (key: string, value: string) => { attrs[key] = value; },
    classList: { add: (value: string) => classes.add(value), contains: (value: string) => classes.has(value) },
  };
  const window = {
    navigator: { userAgent: 'Mac OS X' },
    localStorage: { getItem: () => 'cristal-puro' },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    getComputedStyle: () => ({ getPropertyValue: () => material }),
    addEventListener: (name: string, callback: (event?: any) => void) => events.set(name, callback),
    __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown) => { calls.push({ command, args }); } },
  };
  const document = { documentElement: root, addEventListener: (name: string, callback: () => void) => events.set(name, callback) };
  new Function('window', 'document', init)(window, document);
  events.get('DOMContentLoaded')?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(attrs['data-theme']).toBe('cristal-puro');
  expect(calls).toContainEqual({ command: 'set_window_material', args: { material: 'none', transparency: 60 } });
  material = 'sidebar';
  events.get('wa-theme-preference')?.({ detail: 'macos' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(calls.at(-1)).toEqual({ command: 'set_window_material', args: { material: 'sidebar', transparency: 60 } });
});
