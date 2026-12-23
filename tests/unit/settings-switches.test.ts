import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

describe('interruptores de Ajustes', () => {
  test('un único Toggle Liquid Glass con rol switch, foco visible y teclado nativo', () => {
    const toggle = read('src/components/ui/Toggle.astro');
    expect(toggle).toContain('type="button"');
    expect(toggle).toContain('role="switch"');
    expect(toggle).toContain('aria-checked=');
    expect(toggle).toContain('aria-label={label}');
    expect(toggle).toContain('focus-visible:outline-primary');
    expect(toggle).toContain('disabled');
    expect(toggle).not.toContain('<style');
    expect(existsSync(join(root, 'src/components/whatsapp/settings/SettingsSwitch.astro'))).toBe(
      false,
    );
  });

  test('las secciones de Ajustes reutilizan Toggle y no mantienen estilos duplicados', () => {
    for (const file of [
      'SettingsAppearance.astro',
      'SettingsPrivacy.astro',
      'SettingsNotifications.astro',
    ]) {
      const source = read(`src/components/whatsapp/settings/${file}`);
      expect(source).not.toContain('SettingsSwitch');
      expect(source).toContain("import Toggle from '../../ui/Toggle.astro'");
    }
    const appearance = read('src/components/whatsapp/settings/SettingsAppearance.astro');
    expect(appearance.match(/<Toggle/g)?.length).toBe(2);
    const notifications = read('src/components/whatsapp/settings/SettingsNotifications.astro');
    expect(notifications.match(/<Toggle/g)?.length).toBe(3);
  });

  test('los avisos de escritorio usan color neutro y los errores reales conservan text-error', () => {
    const privacy = read('src/components/whatsapp/settings/SettingsPrivacy.astro');
    const notifications = read('src/components/whatsapp/settings/SettingsNotifications.astro');
    expect(privacy).toMatch(/id="lock-settings-message"[\s\S]*?class="text-body-md text-on-surface-variant"/);
    expect(privacy).not.toMatch(/id="lock-settings-message"[\s\S]*?class="text-body-md text-error"/);
    expect(notifications).toMatch(
      /id="notifications-message"[\s\S]*?class="text-body-md text-on-surface-variant"/,
    );
    expect(notifications).not.toMatch(
      /id="notifications-message"[\s\S]*?class="text-body-md text-error"/,
    );
    expect(read('src/scripts/settings.ts')).toContain("classList.toggle('text-error', isError)");
    expect(read('src/scripts/notification-settings.ts')).toContain(
      "classList.toggle('text-error', isError)",
    );
  });
});
