import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isRetryableUpdaterError, updaterErrorMessage } from '../../src/scripts/updater-messages';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('actualizar sin permiso de GitHub', () => {
  test('el límite de peticiones se reintenta y no habla de permiso como causa', () => {
    expect(updaterErrorMessage('updater_rate_limited')).toContain('No es un problema de permiso');
    expect(isRetryableUpdaterError('updater_rate_limited')).toBe(true);
    expect(updaterErrorMessage('updater_no_token')).toContain('privado');
  });

  test('el permiso es opcional y va plegado', () => {
    const about = read('src/components/whatsapp/settings/SettingsAbout.astro');
    expect(about).toContain('<details id="updater-token-details"');
    expect(about).toContain('Permiso de GitHub (opcional)');
    expect(about).toContain('id="updater-recheck"');
    expect(about).toContain('id="updater-token-notice"');
  });

  test('el aviso de llamada solo ofrece la app oficial si está instalada', () => {
    const alert = read('src/components/whatsapp/calls/IncomingCallAlert.svelte');
    expect(alert).toContain('{#if officialApp}');
    expect(alert).toContain('officialAppInstalled');
    expect(alert).toContain('Contesta en tu teléfono');
  });
});
