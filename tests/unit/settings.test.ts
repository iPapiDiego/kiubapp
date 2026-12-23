import { describe, expect, test } from 'bun:test';
import {
  GLASS_STORAGE_KEY,
  SPECULAR_STORAGE_KEY,
  THEME_STORAGE_KEY,
  matchesSearch,
  parseGlass,
  parseSpecular,
  parseTheme,
  resolveTheme,
  shortcutHelp,
} from '../../src/scripts/settings';

describe('preferencias de apariencia', () => {
  test('usa claves de almacenamiento del contrato', () => {
    expect(THEME_STORAGE_KEY).toBe('theme');
    expect(GLASS_STORAGE_KEY).toBe('glass');
    expect(SPECULAR_STORAGE_KEY).toBe('specular');
  });

  test('tema válido o claro por defecto', () => {
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('system')).toBe('system');
    expect(parseTheme(null)).toBe('light');
    expect(parseTheme('oscuro')).toBe('light');
  });

  test('system sigue prefers-color-scheme', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  test('estilo de ventana válido o translúcido por defecto', () => {
    expect(parseGlass('satin')).toBe('satin');
    expect(parseGlass('translucent')).toBe('translucent');
    expect(parseGlass('arctic')).toBe('arctic');
    expect(parseGlass(null)).toBe('translucent');
    expect(parseGlass('otro')).toBe('translucent');
  });

  test('los reflejos especulares están activos salvo "off"', () => {
    expect(parseSpecular(null)).toBe(true);
    expect(parseSpecular('on')).toBe(true);
    expect(parseSpecular('off')).toBe(false);
  });

  test('búsqueda sin distinguir mayúsculas ni acentos', () => {
    expect(matchesSearch('Apariencia y Cristal', 'apariencia')).toBe(true);
    expect(matchesSearch('Notificaciones', 'NOTIF')).toBe(true);
    expect(matchesSearch('Descarga automática HD', 'automatica')).toBe(true);
    expect(matchesSearch('Privacidad', 'tema')).toBe(false);
    expect(matchesSearch('Privacidad', '  ')).toBe(true);
  });
});

describe('atajos reales del shell', () => {
  test('macOS usa Cmd y el orden de shortcutSection', () => {
    const shortcuts = shortcutHelp('macos');
    expect(shortcuts).toEqual([
      { label: 'Chats', keys: ['Cmd', '1'] },
      { label: 'Llamadas', keys: ['Cmd', '2'] },
      { label: 'Estados', keys: ['Cmd', '3'] },
      { label: 'Galería', keys: ['Cmd', '4'] },
      { label: 'Ajustes', keys: ['Cmd', ','] },
    ]);
  });

  test('Linux usa Ctrl para los mismos atajos', () => {
    const shortcuts = shortcutHelp('linux');
    expect(shortcuts).toHaveLength(5);
    expect(shortcuts.every((entry) => entry.keys[0] === 'Ctrl')).toBe(true);
    expect(shortcuts.at(-1)).toEqual({ label: 'Ajustes', keys: ['Ctrl', ','] });
  });
});
