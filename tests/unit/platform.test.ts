import { describe, expect, test } from 'bun:test';
import { detectPlatform, getPrimaryModifier, isTauriRuntime } from '../../src/lib/platform';

describe('platform helpers', () => {
  test('usa Cmd en macOS y Ctrl en Linux/otros', () => {
    expect(getPrimaryModifier('macos')).toBe('Cmd');
    expect(getPrimaryModifier('linux')).toBe('Ctrl');
    expect(getPrimaryModifier('other')).toBe('Ctrl');
  });

  test('detecta una plataforma válida', () => {
    expect(['macos', 'linux', 'other']).toContain(detectPlatform());
  });

  test('no está en runtime Tauri fuera de la app', () => {
    expect(isTauriRuntime()).toBe(false);
  });
});
