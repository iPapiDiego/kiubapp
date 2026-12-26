/**
 * U5, U6 y U8 (1.3.0): en deb, rpm y Arch la app se actualiza desde Ajustes y
 * GitHub queda solo como respaldo.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isRetryableUpdaterError, updaterErrorMessage } from '../../src/scripts/updater-messages';
import { updaterView } from '../../src/scripts/updater-view';
import type { UpdaterStatus } from '../../src/types';

type Family = 'deb' | 'rpm' | 'arch';
type Status = UpdaterStatus & { packageFamily?: Family | null };
/** Campo nuevo de la vista: el botón que instala. */
type InstallButton = { visible: boolean; label: string };

const FAMILIES: Family[] = ['deb', 'rpm', 'arch'];
const FAILURES = [
  'updater_auth_unavailable',
  'updater_dependency_missing',
  'updater_package_busy',
  'updater_package_mismatch',
  'updater_install_failed',
  'updater_invalid_signature',
];
const NEW_CODES = FAILURES.slice(0, 4);
const UPDATE = { version: '9.9.9', notes: '', publishedAt: null };

function status(overrides: Partial<Status> = {}): Status {
  return {
    currentVersion: '1.3.0', hasToken: false, configured: true, installKind: 'linuxDeb',
    packageFamily: 'deb', canInstall: true, checkOnStartup: true, lastCheckedAt: null,
    autoUpdate: true, autoBlocked: null, phase: 'available', update: UPDATE,
    progress: null, error: null, ...overrides,
  };
}
const view = (overrides: Partial<Status> = {}) => {
  const result = updaterView(status(overrides));
  return { ...result, install: (result as unknown as { install?: InstallButton }).install };
};
const failed = (code: string) => view({ phase: 'error', error: { code, message: 'x' } });

describe('paquetes de Linux que se actualizan desde la app', () => {
  for (const packageFamily of FAMILIES) {
    test(`${packageFamily}: ofrece «Actualizar» y no manda a GitHub`, () => {
      const result = view({ packageFamily });
      expect(result.install).toEqual({ visible: true, label: 'Actualizar' });
      expect(result.release.visible).toBe(false);
      expect(result.showDebNotice).toBe(false);
      expect(result.auto.visible).toBe(false);
    });
  }

  test('durante la descarga, la firma y la instalación no hay botón ni GitHub', () => {
    for (const phase of ['downloading', 'verifying', 'installing'] as const) {
      const result = view({ phase });
      expect(result.install?.visible).toBe(false);
      expect(result.release.visible).toBe(false);
      expect(result.check.disabled).toBe(true);
    }
  });

  test('lista para reiniciar: sin instalar, sin buscar y sin GitHub', () => {
    const result = view({ phase: 'ready' });
    expect(result.install?.visible).toBe(false);
    expect(result.check.visible).toBe(false);
    expect(result.release.visible).toBe(false);
  });

  test('sin versión nueva no hay botón de actualizar ni de GitHub', () => {
    const result = view({ phase: 'upToDate', update: null });
    expect(result.install?.visible).toBe(false);
    expect(result.release.visible).toBe(false);
  });

  test('contraseña cancelada: vuelve a ofrecer «Actualizar» sin aviso de error', () => {
    const result = view({ phase: 'available', error: null });
    expect(result.install).toEqual({ visible: true, label: 'Actualizar' });
    expect(result.release.visible).toBe(false);
    expect(result.phaseText).toBeNull();
    expect(result.autoNotice).toBeNull();
  });

  test('si la instalación falla, GitHub aparece como respaldo', () => {
    for (const code of FAILURES) {
      const result = failed(code);
      expect([code, result.release]).toEqual([
        code,
        { visible: true, label: 'Descargar la nueva versión' },
      ]);
    }
  });

  test('si no se sabe qué paquete es, queda el respaldo de GitHub', () => {
    const result = view({ packageFamily: null, canInstall: false });
    expect(result.install?.visible).toBe(false);
    expect(result.release).toEqual({ visible: true, label: 'Descargar la nueva versión' });
    expect(result.showDebNotice).toBe(true);
    expect(result.auto.visible).toBe(false);
  });
});

describe('macOS y AppImage no cambian', () => {
  test('conservan «Descargar e instalar» y no enseñan GitHub', () => {
    for (const installKind of ['macosApp', 'linuxAppImage'] as const) {
      const result = view({ installKind, packageFamily: null });
      expect(result.install).toEqual({ visible: true, label: 'Descargar e instalar' });
      expect(result.release.visible).toBe(false);
    }
  });
});

describe('mensajes propios al fallar la instalación', () => {
  test('cada causa tiene un texto distinto del genérico y de las demás', () => {
    const generic = updaterErrorMessage('codigo_desconocido');
    const messages = NEW_CODES.map((code) => updaterErrorMessage(code));
    expect(messages).not.toContain(generic);
    expect(new Set(messages).size).toBe(NEW_CODES.length);
  });

  test('se puede reintentar tras resolver la causa', () => {
    for (const code of NEW_CODES) expect([code, isRetryableUpdaterError(code)]).toEqual([code, true]);
  });
});

describe('pantalla de Ajustes', () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

  test('el botón de instalar toma visibilidad y texto de la vista', () => {
    const script = read('src/scripts/updater-settings.ts');
    expect(script).toContain('view.install.visible');
    expect(script).toContain('view.install.label');
  });

  test('el estado compartido dice de qué paquete se trata', () => {
    expect(read('src/types/updater.ts')).toContain('packageFamily');
  });
});
