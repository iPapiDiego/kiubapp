import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assetApiUrl,
  buildLatestJson,
  normalizeVersion,
  updaterTargetForFile,
} from '../../scripts/release/latest-json';
import {
  formatUpdaterDate,
  isNeutralUpdaterNotice,
  isRetryableUpdaterError,
  shouldDisableCheck,
  updaterErrorMessage,
  updaterPhaseText,
  updaterProgressPercent,
} from '../../src/scripts/updater-settings';
import type { UpdaterStatus } from '../../src/types';

const root = join(import.meta.dir, '../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'wa-latest-json-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function baseStatus(overrides: Partial<UpdaterStatus> = {}): UpdaterStatus {
  return {
    currentVersion: '0.1.0',
    hasToken: true,
    configured: true,
    installKind: 'macosApp',
    canInstall: true,
    checkOnStartup: true,
    lastCheckedAt: null,
    phase: 'idle',
    update: null,
    progress: null,
    error: null,
    ...overrides,
  };
}

/** Vacía, o el archivo `.pub` de minisign en base64 (nunca una clave privada). */
function isEmptyOrMinisignPublicKey(value: string): boolean {
  if (value === '') return true;
  const [comment = '', key = '', ...rest] = atob(value).trimEnd().split('\n');
  return (
    rest.length === 0 &&
    comment.startsWith('untrusted comment: minisign public key') &&
    atob(key).length === 42 &&
    atob(key).startsWith('Ed')
  );
}

describe('latest.json para el actualizador', () => {
  test('normaliza versiones y deduce targets de macOS y Linux', () => {
    expect(normalizeVersion('v0.2.0')).toBe('0.2.0');
    expect(normalizeVersion(' 1.2.3-beta.1 ')).toBe('1.2.3-beta.1');
    expect(() => normalizeVersion('0.2')).toThrow();
    expect(updaterTargetForFile('WhatsApp.app.tar.gz')).toBe('darwin-aarch64');
    expect(updaterTargetForFile('WhatsApp_0.2.0_aarch64.app.tar.gz')).toBe('darwin-aarch64');
    expect(updaterTargetForFile('WhatsApp_0.2.0_x64.app.tar.gz')).toBe('darwin-x86_64');
    expect(updaterTargetForFile('WhatsApp_0.2.0_amd64.AppImage.tar.gz')).toBe('linux-x86_64');
    expect(updaterTargetForFile('WhatsApp_0.2.0_arm64.AppImage.tar.gz')).toBe('linux-aarch64');
    expect(updaterTargetForFile('WhatsApp_0.2.0_amd64.deb')).toBeNull();
    expect(updaterTargetForFile('SHA256SUMS')).toBeNull();
    expect(assetApiUrl(42)).toBe(
      'https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/42',
    );
    expect(() => assetApiUrl(0)).toThrow();
  });

  test('genera platforms con URL de la API, firma, notas y fecha', () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, 'WhatsApp.app.tar.gz'), 'app');
      writeFileSync(join(dir, 'WhatsApp.app.tar.gz.sig'), 'firma-mac\n');
      writeFileSync(join(dir, 'WhatsApp_0.2.0_amd64.AppImage.tar.gz'), 'img');
      writeFileSync(join(dir, 'WhatsApp_0.2.0_amd64.AppImage.tar.gz.sig'), 'firma-linux');
      writeFileSync(join(dir, 'WhatsApp_0.2.0_amd64.deb'), 'deb');
      writeFileSync(join(dir, 'WhatsApp_0.2.0_amd64.deb.sig'), 'firma-deb');
      writeFileSync(join(dir, 'SHA256SUMS'), 'sumas');
      const manifest = buildLatestJson({
        version: 'v0.2.0',
        notes: '  Notas en texto plano\n',
        pubDate: '2026-01-02T03:04:05.000Z',
        assetsDir: dir,
        releaseAssets: [
          { id: 11, name: 'WhatsApp.app.tar.gz' },
          { id: 22, name: 'WhatsApp_0.2.0_amd64.AppImage.tar.gz' },
          { id: 33, name: 'WhatsApp_0.2.0_amd64.deb' },
        ],
      });
      expect(manifest).toEqual({
        version: '0.2.0',
        notes: 'Notas en texto plano',
        pub_date: '2026-01-02T03:04:05.000Z',
        platforms: {
          'darwin-aarch64': {
            signature: 'firma-mac',
            url: 'https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/11',
          },
          'linux-x86_64': {
            signature: 'firma-linux',
            url: 'https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/22',
          },
          'linux-x86_64-deb': {
            signature: 'firma-deb',
            url: 'https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/33',
          },
        },
      });
    });
  });

  test('falla si falta la firma, el asset id o hay targets duplicados', () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, 'WhatsApp.app.tar.gz'), 'app');
      expect(() =>
        buildLatestJson({
          version: '0.2.0',
          assetsDir: dir,
          releaseAssets: [{ id: 1, name: 'WhatsApp.app.tar.gz' }],
        }),
      ).toThrow('Falta la firma');
      writeFileSync(join(dir, 'WhatsApp.app.tar.gz.sig'), 'firma');
      expect(() =>
        buildLatestJson({
          version: '0.2.0',
          assetsDir: dir,
          releaseAssets: [],
        }),
      ).toThrow('No hay id de asset');
      writeFileSync(join(dir, 'WhatsApp_0.2.0_aarch64.app.tar.gz'), 'app2');
      writeFileSync(join(dir, 'WhatsApp_0.2.0_aarch64.app.tar.gz.sig'), 'firma2');
      expect(() =>
        buildLatestJson({
          version: '0.2.0',
          assetsDir: dir,
          releaseAssets: [
            { id: 1, name: 'WhatsApp.app.tar.gz' },
            { id: 2, name: 'WhatsApp_0.2.0_aarch64.app.tar.gz' },
          ],
        }),
      ).toThrow('más de un artefacto');
    });
  });

  test('CLI escribe latest.json desde archivos de versión y .sig', () => {
    withTempDir((dir) => {
      const assets = join(dir, 'assets');
      mkdirSync(assets);
      writeFileSync(join(assets, 'WhatsApp.app.tar.gz'), 'app');
      writeFileSync(join(assets, 'WhatsApp.app.tar.gz.sig'), 'firma-local');
      writeFileSync(join(dir, 'release.json'), JSON.stringify({
        assets: [{ id: 77, name: 'WhatsApp.app.tar.gz' }],
      }));
      writeFileSync(join(dir, 'notes.md'), 'Notas de la versión');
      const out = join(dir, 'latest.json');
      const result = Bun.spawnSync(
        [
          'bun',
          join(root, 'scripts/release/latest-json.ts'),
          '--version',
          'v1.2.3',
          '--assets-dir',
          assets,
          '--release-json',
          join(dir, 'release.json'),
          '--notes-file',
          join(dir, 'notes.md'),
          '--pub-date',
          '2026-02-03T04:05:06.000Z',
          '--out',
          out,
        ],
        { cwd: dir },
      );
      expect(result.exitCode).toBe(0);
      expect(existsSync(out)).toBe(true);
      const parsed = JSON.parse(readFileSync(out, 'utf8'));
      expect(parsed.version).toBe('1.2.3');
      expect(parsed.notes).toBe('Notas de la versión');
      expect(parsed.pub_date).toBe('2026-02-03T04:05:06.000Z');
      expect(parsed.platforms['darwin-aarch64']).toEqual({
        signature: 'firma-local',
        url: 'https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets/77',
      });
    });
  });
});

describe('Ajustes > Acerca de: textos y estados del actualizador', () => {
  test('mensajes de error claros, reintentables y sin datos sensibles', () => {
    expect(updaterErrorMessage('updater_offline')).toContain('Sin conexión');
    expect(updaterErrorMessage('updater_unauthorized')).toContain('caducado');
    expect(updaterErrorMessage('updater_forbidden')).toContain('Contents: read');
    expect(updaterErrorMessage('updater_invalid_signature')).toContain('firma');
    expect(updaterErrorMessage('updater_no_space')).toContain('espacio');
    expect(updaterErrorMessage('updater_unconfigured')).toBe(
      'Aún no configurada: falta la clave pública de actualizaciones.',
    );
    expect(updaterErrorMessage('otro_codigo')).toBe('No se pudo completar la operación.');
    for (const code of ['updater_offline', 'updater_unauthorized', 'updater_forbidden',
      'updater_invalid_signature', 'updater_no_space']) {
      expect(isRetryableUpdaterError(code)).toBe(true);
    }
    expect(isRetryableUpdaterError('updater_unconfigured')).toBe(false);
    expect(isRetryableUpdaterError('updater_no_token')).toBe(false);
    expect(isNeutralUpdaterNotice('updater_unconfigured')).toBe(true);
    expect(isNeutralUpdaterNotice('updater_no_token')).toBe(true);
    expect(isNeutralUpdaterNotice('updater_offline')).toBe(false);
  });

  test('el botón de buscar no exige permiso; se desactiva sin configurar y en ready/restarting', () => {
    expect(shouldDisableCheck(baseStatus({ hasToken: false }))).toBe(false);
    expect(shouldDisableCheck(baseStatus())).toBe(false);
    expect(shouldDisableCheck(baseStatus({ configured: false, hasToken: false }))).toBe(true);
    expect(shouldDisableCheck(baseStatus({ phase: 'ready' }))).toBe(true);
    expect(shouldDisableCheck(baseStatus({ phase: 'restarting' }))).toBe(true);
    expect(shouldDisableCheck(baseStatus({ phase: 'available' }))).toBe(false);
  });

  test('fecha de última búsqueda, progreso y fase', () => {
    expect(formatUpdaterDate(null)).toBe('Nunca');
    expect(formatUpdaterDate(undefined)).toBe('Nunca');
    expect(formatUpdaterDate(Date.UTC(2026, 0, 2, 3, 4, 5))).toMatch(/2026/);
    expect(updaterProgressPercent(null)).toBeNull();
    expect(updaterProgressPercent({ downloaded: 50, total: 100, percent: null })).toBe(50);
    expect(updaterProgressPercent({ downloaded: 50, total: null, percent: 42 })).toBe(42);
    expect(updaterProgressPercent({ downloaded: 50, total: 0, percent: null })).toBeNull();
    expect(updaterPhaseText(baseStatus({ phase: 'checking' }))).toContain('Buscando');
    expect(updaterPhaseText(baseStatus({ phase: 'ready' }))).toContain('Reinicia');
    expect(updaterPhaseText(baseStatus({ phase: 'unconfigured' }))).toBe('Aún no configurada.');
    expect(
      updaterPhaseText(
        baseStatus({
          phase: 'error',
          error: { code: 'updater_offline', message: 'Sin conexión.' },
        }),
      ),
    ).toBe('No se pudo completar la operación.');
  });

  test('Acerca de incluye todos los controles y textos de seguridad', () => {
    const about = read('src/components/whatsapp/settings/SettingsAbout.astro');
    for (const id of [
      'app-version',
      'updater-check',
      'updater-last-check',
      'updater-phase',
      'updater-neutral-notice',
      'updater-error',
      'updater-error-text',
      'updater-retry',
      'updater-update',
      'updater-update-title',
      'updater-update-notes',
      'updater-install',
      'updater-restart',
      'updater-progress-wrap',
      'updater-progress',
      'updater-progress-fill',
      'updater-progress-label',
      'updater-dev-notice',
      'updater-deb-notice',
      'updater-open-release',
      'updater-release-status',
      'updater-check-startup',
      'updater-token-card',
      'updater-token-form',
      'updater-token-input',
      'updater-token-save',
      'updater-token-remove',
      'updater-token-hint',
      'updater-token-status',
      'updater-token-message',
    ]) {
      expect(about).toContain(`id="${id}"`);
    }
    expect(about).toContain('type="password"');
    expect(about).toContain('Buscar actualizaciones');
    expect(about).toContain('Reiniciar para actualizar');
    expect(about).toContain('Descargar la nueva versión');
    expect(about).toContain('for="updater-check-startup"');
    expect(about).toContain('Buscar al iniciar');
    expect(about).toContain('Permiso de GitHub');
    expect(about).toContain('Contents: read');
    expect(about).toContain('llavero de este equipo');
    expect(about).toContain('cada 24 h mientras siga abierta');
    expect(about).not.toContain('updater-current-version');
    expect(about).toContain('bg-error-container/40');
    expect(about).not.toContain('gh release');
    expect(about).toContain('role="progressbar"');
    expect(about).toContain('aria-valuetext');
    expect(about).toContain('aria-live="polite"');
    expect(about).not.toContain('http://');
    const wrapper = read('src/lib/tauri/updater.ts');
    expect(wrapper).toContain("updater://state");
    const script = read('src/scripts/updater-settings.ts');
    expect(script).toContain('onUpdaterState');
    expect(script).toContain('isNeutralUpdaterNotice');
    expect(script).toContain('shouldDisableCheck');
    expect(script).toContain("setHidden('updater-token-card'");
    expect(script).not.toContain('innerHTML');
    expect(script).not.toContain('localStorage');
    expect(script).not.toContain('console.');
    expect(script).toContain("input.value = ''");
  });

  test('Rust y configuración: token en llavero, HTTPS, firma y capacidades mínimas', () => {
    const updater = read('src-tauri/src/services/updater.rs');
    const network = read('src-tauri/src/services/updater/network.rs');
    const service = read('src-tauri/src/services/updater/service.rs');
    expect(updater).toContain('github-updater-token');
    expect(updater).toContain('SecretToken(<oculto>)');
    expect(network).toContain('ALLOWED_HOSTS');
    expect(network).toContain('allow_http: false');
    expect(network).toContain('application/octet-stream');
    expect(network).toContain('https_only(true)');
    expect(service).toContain('tauri_plugin_updater');
    expect(service).toContain('verify_plugin_update');
    expect(service).toContain('cached_token_presence');
    expect(service).not.toContain('println!');
    expect(service).not.toContain('dbg!');
    const config = JSON.parse(read('src-tauri/tauri.conf.json'));
    expect(isEmptyOrMinisignPublicKey(config.plugins.updater.pubkey)).toBe(true);
    expect(config.plugins.updater.requireSignedVersion).toBe(true);
    expect(config.bundle.createUpdaterArtifacts).toBe(true);
    const cap = JSON.parse(read('src-tauri/capabilities/default.json'));
    expect(cap.permissions).toEqual([
      'core:event:allow-listen',
      'core:event:allow-unlisten',
      'core:window:allow-start-dragging',
    ]);
    expect(config.app.security.csp).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: asset: http://asset.localhost; media-src 'self' asset: http://asset.localhost; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
    );
    const commands = read('src-tauri/src/commands/updater.rs');
    expect(commands).toContain('spawn_blocking');
  });

  test('release.yml firma, sube latest.json y avisa si faltan secretos', () => {
    const workflow = read('.github/workflows/release.yml');
    expect(workflow).toContain('TAURI_SIGNING_PRIVATE_KEY');
    expect(workflow).toContain('TAURI_SIGNING_PRIVATE_KEY_PASSWORD');
    expect(workflow).toContain('scripts/release/latest-json.ts');
    expect(workflow).toContain('"createUpdaterArtifacts":false');
    expect(workflow).toContain('sin actualizador');
    expect(workflow).not.toContain('scripts/linux/update.sh');
    const draftStart = workflow.indexOf('  draft:');
    const checkout = workflow.indexOf('actions/checkout', draftStart);
    const download = workflow.indexOf('actions/download-artifact', draftStart);
    expect(checkout).toBeGreaterThan(-1);
    expect(download).toBeGreaterThan(checkout);
    const macos = read('scripts/build-macos.sh');
    expect(macos).toContain('--bundles app,dmg');
    expect(macos).toContain('createUpdaterArtifacts');
  });
});
