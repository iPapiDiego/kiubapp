import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const SETTINGS = 'src/components/whatsapp/settings';
const FILES = [
  'NotificationDetails.svelte',
  'SoundSelect.svelte',
  'SettingsChats.astro',
  'SettingsAppearance.astro',
  'SettingsPrivacy.astro',
  'SettingsNotifications.astro',
  'NotificationDnd.svelte',
] as const;

describe('A3 · controles de Ajustes con el tema', () => {
  test('un solo estilo compartido para desplegables, botones y horas', () => {
    const css = read('src/styles/settings-controls.css');
    expect(read('src/styles/global.css')).toContain('@import "./settings-controls.css";');
    expect(css).toContain('#settings-panel');
    expect(css).toContain('.settings-control');
    expect(css).toMatch(/height:\s*44px;/);
    expect(css).toContain('border-radius: var(--radius-lg);');
    expect(css).toContain('appearance: none;');
    expect(css).toMatch(/\.settings-control:focus-visible/);
    expect(css).toMatch(/\.settings-checkbox:focus-visible/);
    expect(css).toContain('var(--color-primary)');
    expect(css).toContain('var(--color-on-surface)');
    expect(css).toMatch(/\.settings-checkbox:checked/);
    expect(css).toMatch(/\.settings-check\b/);
    expect(css).not.toContain('bg-surface-container');
  });

  test('todos los desplegables usan el estilo compartido y la superficie del tema', () => {
    for (const file of FILES) {
      const source = read(`${SETTINGS}/${file}`);
      if (!source.includes('<select')) continue;
      expect(source, `${file}: conserva el select nativo`).toContain('<select');
      expect(source, `${file}: glass-field`).toMatch(/<select[\s\S]{0,500}?glass-field[\s\S]{0,500}?settings-select/);
      expect(source, `${file}: settings-control`).toMatch(/<select[\s\S]{0,500}?settings-control/);
      expect(source, `${file}: sin gris opaco`).not.toMatch(/<select[^>]*bg-surface-container/);
      expect(source, `${file}: sin glass-select antiguo`).not.toMatch(/<select[^>]*glass-select(?![-\w])/);
    }
  });

  test('los botones Escuchar y los controles de avisos siguen el mismo estilo', () => {
    const sound = read(`${SETTINGS}/SoundSelect.svelte`);
    expect(sound).toContain('const CONTROL = \'glass-field settings-control');
    expect(sound).toMatch(/<button[^>]*class="\{CONTROL\}/);
    expect(sound).not.toContain('bg-surface-container');
    const details = read(`${SETTINGS}/NotificationDetails.svelte`);
    expect(details).not.toContain('bg-surface-container');
    expect(details).toMatch(/<button[\s\S]{0,400}?settings-control/);
    const notifications = read(`${SETTINGS}/SettingsNotifications.astro`);
    expect(notifications).toContain('settings-control');
    expect(notifications).not.toContain('bg-surface-container');
  });

  test('las casillas usan la marca del tema y las filas de Grupos alinean sus controles', () => {
    for (const file of ['NotificationDetails.svelte', 'NotificationDnd.svelte']) {
      const source = read(`${SETTINGS}/${file}`);
      expect(source, file).toContain('settings-checkbox');
      expect(source, file).toContain('settings-check-mark');
    }
    const details = read(`${SETTINGS}/NotificationDetails.svelte`);
    expect(details).toContain('settings-row-controls');
    expect(details).toContain('justify-end');
  });
});
