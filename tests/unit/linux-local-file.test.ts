import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '../../scripts/linux/whatsapp.sh');
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** Equipo falso SIN gh: instala desde un archivo ya descargado. */
function machine(apt: boolean, { packageName = 'whats-app', sumOk = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wa local '));
  dirs.push(dir);
  const bin = join(dir, 'bin');
  const home = join(dir, 'home');
  const downloads = join(dir, 'Mis descargas');
  for (const path of [bin, home, downloads]) mkdirSync(path);
  for (const name of ['bash', 'env', 'mktemp', 'find', 'head', 'awk', 'basename', 'cat', 'chmod', 'mkdir', 'cp', 'mv', 'rm', 'rmdir', 'dirname', 'cut', 'grep']) {
    symlinkSync(Bun.which(name)!, join(bin, name));
  }
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake('uname', '[[ "$1" == -s ]] && echo Linux || echo x86_64');
  fake('sha256sum', `exit ${sumOk ? 0 : 1}`);
  if (apt) {
    fake('apt-get', 'exit 0');
    fake('dpkg-query', 'exit 1');
    fake('dpkg-deb', `[[ "$3" == Package ]] && echo ${packageName} || echo amd64`);
    fake('sudo', 'echo "$@" >>"$HOME/sudo.log"');
  }
  const file = (name: string) => {
    const path = join(downloads, name);
    writeFileSync(path, '#!/usr/bin/env bash\nmkdir -p squashfs-root\n: >squashfs-root/.DirIcon\n');
    return path;
  };
  const run = (args: string[], input = 's\n') => {
    const result = Bun.spawnSync([join(bin, 'bash'), script, ...args], {
      env: { PATH: bin, HOME: home, TMPDIR: dir },
      stdin: Buffer.from(input),
    });
    return { code: result.exitCode, out: result.stdout.toString() + result.stderr.toString() };
  };
  return { home, downloads, file, run };
}

describe('whatsapp.sh con un archivo local, sin gh', () => {
  test('instala el AppImage en el menú con su icono y lo actualiza', () => {
    const { home, file, run } = machine(false);
    expect(run(['install', file('WhatsApp_1.0.0_amd64.AppImage')]).code).toBe(0);
    const entry = readFileSync(join(home, '.local/share/applications/whatsapp-app.desktop'), 'utf8');
    expect(entry).toContain('Categories=Network;InstantMessaging;');
    expect(existsSync(join(home, '.local/share/icons/hicolor/512x512/apps/whatsapp-app.png'))).toBe(true);
    const updated = run(['update', file('WhatsApp_1.1.0_amd64.AppImage')]);
    expect(updated.code).toBe(0);
    const version = join(home, '.local/share/whatsapp-app-installer/version');
    expect(readFileSync(version, 'utf8')).toBe('1.1.0\n');
  });

  test('instala el .deb con apt tras confirmar', () => {
    const { home, file, run } = machine(true);
    const deb = file('WhatsApp_1.0.0_amd64.deb');
    expect(run(['install', deb], 'n\n').code).not.toBe(0);
    expect(existsSync(join(home, 'sudo.log'))).toBe(false);
    const result = run(['install', deb]);
    expect(result.code).toBe(0);
    expect(result.out).toContain('sin SHA256SUMS');
    expect(readFileSync(join(home, 'sudo.log'), 'utf8')).toContain('apt-get install -y --reinstall ');
  });

  test('rechaza otro paquete, una suma que no coincide y un archivo que no existe', () => {
    const other = machine(true, { packageName: 'otra-cosa' });
    expect(other.run(['install', other.file('x_1.0.0_amd64.deb')]).out).toContain('no es el paquete');
    const bad = machine(false, { sumOk: false });
    const image = bad.file('WhatsApp_1.0.0_amd64.AppImage');
    writeFileSync(join(bad.downloads, 'SHA256SUMS'), 'abc  WhatsApp_1.0.0_amd64.AppImage\n');
    expect(bad.run(['install', image]).out).toContain('no coincide');
    expect(existsSync(join(bad.home, '.local'))).toBe(false);
    expect(bad.run(['install', join(bad.downloads, 'nada.AppImage')]).out).toContain('no se puede leer');
    expect(bad.run(['install']).out).toContain('GitHub CLI');
  });
});
