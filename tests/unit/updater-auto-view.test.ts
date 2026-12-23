import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { updaterView } from '../../src/scripts/updater-view';
import type { UpdaterStatus } from '../../src/types';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function status(overrides: Partial<UpdaterStatus> = {}): UpdaterStatus {
  return {
    currentVersion: '0.0.0', hasToken: true, configured: true, installKind: 'macosApp',
    canInstall: true, checkOnStartup: true, lastCheckedAt: null, autoUpdate: true,
    autoBlocked: null, phase: 'idle', update: null, progress: null, error: null, ...overrides,
  };
}

describe('actualizar automáticamente', () => {
  test('encendido y apagado solo donde la app se sustituye sola', () => {
    expect(updaterView(status()).auto).toMatchObject({ visible: true, checked: true, disabled: false });
    expect(updaterView(status({ autoUpdate: false })).auto.checked).toBe(false);
    expect(updaterView(status({ installKind: 'linuxAppImage' })).auto.visible).toBe(true);
    for (const installKind of ['linuxDeb', 'development', 'unsupported'] as const) {
      expect(updaterView(status({ installKind })).auto.visible).toBe(false);
    }
    expect(updaterView(status({ configured: false })).auto.visible).toBe(false);
  });

  test('sin búsqueda automática no parece activo y lo explica', () => {
    const view = updaterView(status({ checkOnStartup: false }));
    expect(view.auto).toMatchObject({ checked: false, disabled: true });
    expect(view.auto.hint).toContain('activa «Buscar al iniciar»');
  });

  test('carpeta sin permiso o sin espacio: aviso que remite al botón manual', () => {
    for (const autoBlocked of ['updater_not_writable', 'updater_no_space']) {
      const view = updaterView(status({ phase: 'available', autoBlocked }));
      expect(view.autoNotice).toContain('Descargar e instalar');
    }
    expect(updaterView(status({ phase: 'ready', autoBlocked: 'updater_no_space' })).autoNotice).toBeNull();
  });

  test('sin permiso se puede buscar; con 404 aparece «Configurar permiso»', () => {
    const config = JSON.parse(read('src-tauri/tauri.conf.json'));
    expect(config.plugins.updater.pubkey).not.toBe('');
    expect(updaterView(status({ hasToken: false })).check.label).toBe('Buscar actualizaciones');
    const error = { code: 'updater_no_token', message: 'privado' };
    const view = updaterView(status({ hasToken: false, phase: 'error', error }));
    expect(view.check.label).toBe('Configurar permiso');
  });

  test('la clave de prueba nunca es la publicada ni entra en la app', () => {
    const fixture = read('src-tauri/tests/fixtures/updater/prueba.pub').trim();
    const config = JSON.parse(read('src-tauri/tauri.conf.json'));
    expect(config.plugins.updater.pubkey).not.toBe(fixture);
    expect(read('src-tauri/src/services/updater.rs')).toContain(
      '#[cfg(test)]\n#[path = "updater_auto_tests.rs"]',
    );
  });

  test('controles accesibles y aviso «Actualización lista» sin reinicio solo', () => {
    const about = read('src/components/whatsapp/settings/SettingsAbout.astro');
    expect(about).toContain('for="updater-auto"');
    expect(about).toContain('Actualizar automáticamente');
    const toast = read('src/scripts/updater-ready-toast.ts');
    expect(toast).toContain('Actualización lista');
    expect(toast).toContain("setAttribute('role', 'status')");
    expect(toast).not.toContain('updaterRestart');
    expect(toast).not.toContain('innerHTML');
  });
});
