import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const script = join(root, 'scripts/linux/kiubapp.sh');
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** Equipo falso: PATH solo con las órdenes necesarias, HOME temporal y registro de llamadas. */
function machine(apt: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'wa linux '));
  dirs.push(dir);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'home'));
  // Sistema de prueba fijo: sin esto decide el /etc/os-release del equipo que ejecuta la prueba.
  writeFileSync(join(dir, 'os-release'), 'ID=debian\n');
  for (const name of ['bash', 'mktemp', 'find', 'head', 'awk', 'basename', 'cat', 'chmod', 'mkdir', 'cp', 'mv', 'rm', 'rmdir', 'dirname', 'cut', 'grep']) {
    symlinkSync(Bun.which(name)!, join(bin, name));
  }
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  symlinkSync(Bun.which('env')!, join(bin, 'env'));
  fake('uname', '[[ "$1" == -s ]] && echo Linux || echo x86_64');
  fake('sha256sum', 'exit 0');
  fake('gh', `case "$1 $2" in
  'release view') echo v1.0.0 ;;
  'release download')
    while (($#)); do
      case "$1" in --dir) out="$2"; shift ;; --pattern) [[ "$2" == SHA256SUMS ]] || pattern="$2"; shift ;; esac
      shift
    done
    name="KiubApp_1.0.0\${pattern#\\*}"
    printf '#!/usr/bin/env bash\\nmkdir -p squashfs-root\\n: >squashfs-root/.DirIcon\\n' >"$out/$name"
    echo "abc  $name" >"$out/SHA256SUMS" ;;
esac`);
  if (apt) {
    fake('apt-get', 'exit 0');
    fake('dpkg-query', '[[ "$1" == -S ]] && echo "kiub-app: $2" || printf 1.0.0');
    fake('sudo', 'echo "$@" >>"$HOME/sudo.log"');
  }
  const home = join(dir, 'home');
  const run = (args: string[], input = 's\n') =>
    Bun.spawnSync([join(bin, 'bash'), script, ...args], {
      env: { PATH: bin, HOME: home, TMPDIR: dir, WA_OS_RELEASE: join(dir, 'os-release') },
      stdin: Buffer.from(input),
    });
  return { home, run };
}

describe('kiubapp.sh con órdenes falsas', () => {
  test('update --forzar reinstala el .deb aunque sea la misma versión', () => {
    const { home, run } = machine(true);
    expect(run(['update', '--forzar']).exitCode).toBe(0);
    expect(readFileSync(join(home, 'sudo.log'), 'utf8')).toContain('apt-get install -y --reinstall ');
  });

  test('instala el AppImage aunque no traiga carpeta de iconos, y lo desinstala', () => {
    const { home, run } = machine(false);
    const installed = run(['install']);
    expect(installed.stderr.toString()).toBe('');
    expect(installed.exitCode).toBe(0);
    const app = join(home, '.local/bin/whatsapp-app.AppImage');
    const entry = join(home, '.local/share/applications/whatsapp-app.desktop');
    expect(readFileSync(entry, 'utf8')).toContain(`Exec="${app}"`);
    expect(run(['uninstall']).exitCode).toBe(0);
    expect(existsSync(app)).toBe(false);
    expect(existsSync(entry)).toBe(false);
  });

  test.each([
    ['con copia previa la restaura', true, true, 'la del usuario\n'],
    ['sin copia la borra', true, false, null],
    ['si no es nuestra no la toca', false, true, 'ajena\n'],
  ])('al desinstalar, la entrada KiubApp.desktop: %s', (_, ours, backup, expected) => {
    const { home, run } = machine(false);
    const apps = join(home, '.local/share/applications');
    mkdirSync(apps, { recursive: true });
    const entry = join(apps, 'KiubApp.desktop');
    writeFileSync(entry, ours ? '[Desktop Entry]\nX-KiubApp-Custom=true\n' : 'ajena\n');
    if (backup) writeFileSync(`${entry}.original`, 'la del usuario\n');
    expect(run(['uninstall']).exitCode).toBe(0);
    expect(existsSync(entry) ? readFileSync(entry, 'utf8') : null).toBe(expected);
  });

  test('sin confirmación no cambia nada', () => {
    const { home, run } = machine(false);
    expect(run(['install'], 'n\n').exitCode).not.toBe(0);
    expect(existsSync(join(home, '.local'))).toBe(false);
  });
});

describe('ci.yml', () => {
  test('el empaquetado Linux sin clave no pide artefactos firmados', () => {
    const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
    const build = workflow.split('\n').find((line) => line.includes('tauri build'));
    expect(build).toContain('"createUpdaterArtifacts":false');
  });
});
