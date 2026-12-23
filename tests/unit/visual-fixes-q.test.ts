import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('TAREA Q: pulido de Ajustes > Apariencia y especular en oscuro', () => {
  test('las opciones inactivas de Apariencia no anidan glass-card y conservan registro y accesibilidad', () => {
    const appearance = read('src/components/whatsapp/settings/SettingsAppearance.astro');
    expect(appearance).not.toContain('glass-card');
    expect(appearance).toContain('listThemes()');
    expect(appearance).toContain('data-theme-options');
    expect(appearance).toContain('data-theme-option={theme.id}');
    expect(appearance).toContain('data-theme-option="system"');
    expect(appearance).toContain('data-glass-option={glass.value}');
    expect(appearance).toContain('aria-pressed={theme.id === \'light\' ? \'true\' : \'false\'}');
    expect(appearance).toContain('aria-pressed={glass.value === \'translucent\' ? \'true\' : \'false\'}');
    expect((appearance.match(/class="settings-option /g) ?? []).length).toBe(3);
  });

  test('SettingsPanel deja las opciones limpias en reposo y destaca solo activo y hover', () => {
    const panel = read('src/components/whatsapp/SettingsPanel.astro');
    expect(panel).toContain('border: 2px solid transparent;');
    expect(panel).toContain(
      "#settings-panel .settings-option:not([aria-pressed='true']):hover",
    );
    expect(panel).toContain("#settings-panel .settings-option[aria-pressed='true']");
  });

  test('el tema oscuro reduce el especular a 0.10, igual que los temas de escritorio', () => {
    const dark = read('src/styles/themes/dark.css');
    expect(dark).toMatch(/--color-glass-specular:\s*rgb\(255 255 255 \/ 0\.10\);/);
    for (const id of [
      'grafito-oscuro',
      'oled',
      'cristal-oscuro',
      'cristal-puro',
      'macos',
    ]) {
      const css = read(`src/styles/themes/${id}.css`);
      expect(css).toMatch(/--color-glass-specular:\s*rgb\(255 255 255 \/ 0\.10\);/);
    }
  });
});
