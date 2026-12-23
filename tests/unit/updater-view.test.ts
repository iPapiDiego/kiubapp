import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { updaterView } from '../../src/scripts/updater-view';
import type { UpdaterStatus } from '../../src/types';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function status(overrides: Partial<UpdaterStatus> = {}): UpdaterStatus {
  return {
    currentVersion: '0.0.0', hasToken: true, configured: true, installKind: 'macosApp',
    canInstall: true, checkOnStartup: true, lastCheckedAt: null, phase: 'idle',
    update: null, progress: null, error: null, ...overrides,
  };
}
const unconfigured = (installKind: UpdaterStatus['installKind'] = 'macosApp') =>
  updaterView(status({ configured: false, hasToken: false, phase: 'unconfigured', installKind }));

describe('botón de actualizaciones según el estado', () => {
  test('sin clave: ver versiones en GitHub, con explicación y sin búsqueda', () => {
    const view = unconfigured();
    expect(view.check.visible).toBe(false);
    expect(view.release).toEqual({ visible: true, label: 'Ver versiones en GitHub' });
    expect(view.phaseText).toBe(
      'Esta versión no se actualiza sola. Descarga la nueva desde GitHub con tu sesión iniciada.',
    );
    expect(view.showStartup).toBe(false);
    expect(view.showLastCheck).toBe(false);
  });

  test('sin clave: cada instalación tiene su mensaje y ningún aviso repetido', () => {
    const kinds = ['macosApp', 'linuxAppImage', 'linuxDeb', 'development'] as const;
    const views = kinds.map((kind) => unconfigured(kind));
    expect(new Set(views.map((view) => view.phaseText)).size).toBe(kinds.length);
    for (const view of views) {
      expect(view.release.label).toBe('Ver versiones en GitHub');
      expect(view.showDevNotice).toBe(false);
      expect(view.showDebNotice).toBe(false);
    }
    expect(unconfigured('linuxDeb').phaseText).toContain('tu distribución');
    expect(unconfigured('linuxAppImage').phaseText).toContain('AppImage');
    expect(unconfigured('development').phaseText).toContain('desarrollo');
  });

  test('con clave y sin permiso: «Buscar actualizaciones» activo y sin apartado de permiso', () => {
    const view = updaterView(status({ hasToken: false }));
    expect(view.check).toEqual({
      visible: true, label: 'Buscar actualizaciones', disabled: false, action: 'check',
    });
    expect(view.phaseText).toBeNull();
    expect(view.startupHint).not.toContain('permiso');
    expect(view.showToken).toBe(false);
    expect(view.showRecheck).toBe(false);
  });

  test('sin permiso y con 404: «Configurar permiso», apartado visible y se puede volver a buscar', () => {
    const view = updaterView(status({
      hasToken: false, phase: 'error', error: { code: 'updater_no_token', message: 'privado' },
    }));
    expect(view.check).toEqual({
      visible: true, label: 'Configurar permiso', disabled: false, action: 'configure',
    });
    expect(view.showToken).toBe(true);
    expect(view.showRecheck).toBe(true);
  });

  test('el apartado de permiso aparece si ya hay uno o si el permiso es el problema', () => {
    expect(updaterView(status()).showToken).toBe(true);
    for (const code of ['updater_unauthorized', 'updater_forbidden', 'updater_keyring']) {
      const error = { code, message: 'x' };
      expect(updaterView(status({ hasToken: false, phase: 'error', error })).showToken).toBe(true);
    }
    const limited = { code: 'updater_rate_limited', message: 'x' };
    const view = updaterView(status({ hasToken: false, phase: 'error', error: limited }));
    expect([view.showToken, view.check.label]).toEqual([false, 'Buscar actualizaciones']);
  });

  test('permiso rechazado con repositorio público: aviso discreto, sin error', () => {
    expect(updaterView(status()).tokenNotice).toBeNull();
    const view = updaterView(status({ tokenIgnored: true, phase: 'upToDate' }));
    expect(view.tokenNotice).toContain('sin él');
    expect(view.showToken).toBe(true);
  });

  test('con clave y permiso: «Buscar actualizaciones» activo', () => {
    const view = updaterView(status());
    expect(view.check).toEqual({
      visible: true, label: 'Buscar actualizaciones', disabled: false, action: 'check',
    });
    expect(view.phaseText).toBeNull();
    expect(view.showStartup).toBe(true);
    expect(view.showLastCheck).toBe(true);
  });

  test('durante una operación está desactivado y dice qué hace', () => {
    const labels = {
      checking: 'Buscando actualizaciones…',
      downloading: 'Descargando actualización…',
      verifying: 'Comprobando la firma…',
      installing: 'Instalando actualización…',
      restarting: 'Reiniciando…',
    } as const;
    for (const [phase, label] of Object.entries(labels)) {
      const view = updaterView(status({ phase: phase as UpdaterStatus['phase'] }));
      expect(view.check.disabled).toBe(true);
      expect(view.check.label).toBe(label);
    }
  });

  test('lista para reiniciar: no queda un botón apagado, solo el de reiniciar', () => {
    expect(updaterView(status({ phase: 'ready' })).check.visible).toBe(false);
  });

  test('paquetes de Linux y desarrollo con clave: un aviso y un botón de descarga como mucho', () => {
    const deb = updaterView(status({ installKind: 'linuxDeb', canInstall: false }));
    expect(deb.showDebNotice).toBe(true);
    expect(deb.release).toEqual({ visible: true, label: 'Descargar la nueva versión' });
    const dev = updaterView(status({ installKind: 'development', canInstall: false }));
    expect(dev.showDevNotice).toBe(true);
    expect(dev.release.visible).toBe(false);
    const appImage = updaterView(status({ installKind: 'linuxAppImage' }));
    expect(appImage.release.visible).toBe(false);
    expect(appImage.showDebNotice).toBe(false);
  });

  test('la pantalla tiene un único botón de GitHub, anunciado, y enfoca el permiso', () => {
    const about = read('src/components/whatsapp/settings/SettingsAbout.astro');
    expect(about.match(/id="updater-open-release"/g)).toHaveLength(1);
    expect(about).toContain('id="updater-release-row"');
    expect(about).toContain('id="updater-startup-block"');
    expect(about).toContain('aria-describedby="updater-phase updater-deb-notice"');
    const script = read('src/scripts/updater-settings.ts');
    expect(script).toContain('updaterView(status)');
    expect(script).toContain('input.focus()');
    expect(script).toContain('scrollIntoView');
  });
});
