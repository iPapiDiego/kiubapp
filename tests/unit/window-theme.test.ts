import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { setWindowTheme } from '../../src/lib/tauri/shell';

interface InvokeCall {
  command: string;
  args: unknown;
}

const calls: InvokeCall[] = [];
const globals = globalThis as unknown as { window?: unknown };
const originalWindow = globals.window;
globals.window = {
  __TAURI_INTERNALS__: {
    invoke: (command: string, args: unknown) => {
      calls.push({ command, args });
      return Promise.resolve();
    },
  },
};

afterAll(() => {
  globals.window = originalWindow;
});

describe('tema nativo de la ventana', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  test('envía al backend el scheme resuelto o system, nunca el id del tema', async () => {
    for (const theme of ['light', 'dark', 'system'] as const) {
      await setWindowTheme(theme);
    }
    expect(calls).toEqual([
      { command: 'set_window_theme', args: { theme: 'light' } },
      { command: 'set_window_theme', args: { theme: 'dark' } },
      { command: 'set_window_theme', args: { theme: 'system' } },
    ]);
  });

  test('el contrato tipado solo admite light, dark y system', () => {
    const types = readFileSync(new URL('../../src/types/shell.ts', import.meta.url), 'utf8');
    expect(types).toContain("export type WindowTheme = 'light' | 'dark' | 'system';");
    const wrapper = readFileSync(new URL('../../src/lib/tauri/shell.ts', import.meta.url), 'utf8');
    expect(wrapper).toContain("invoke('set_window_theme', { theme })");
  });
});
