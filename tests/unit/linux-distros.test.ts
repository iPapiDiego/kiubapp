import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '../../scripts/linux/kiubapp.sh');
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** Equipo falso de una distribución: su os-release, sus órdenes y un registro de sudo. */
function machine(osRelease: string, commands: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'wa distro '));
  dirs.push(dir);
  const bin = join(dir, 'bin');
  const home = join(dir, 'home');
  for (const path of [bin, home]) mkdirSync(path);
  for (const name of ['bash', 'env', 'mktemp', 'awk', 'basename', 'cat', 'chmod', 'cp', 'rm', 'rmdir', 'dirname', 'cut']) {
    symlinkSync(Bun.which(name)!, join(bin, name));
  }
  const fake = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  fake('uname', '[[ "$1" == -s ]] && echo Linux || echo x86_64');
  fake('sudo', 'echo "$@" >>"$HOME/sudo.log"');
  for (const [name, body] of Object.entries(commands)) fake(name, body);
  writeFileSync(join(dir, 'os-release'), osRelease);
  const run = (args: string[]) => {
    const result = Bun.spawnSync([join(bin, 'bash'), script, ...args], {
      env: { PATH: bin, HOME: home, TMPDIR: dir, WA_OS_RELEASE: join(dir, 'os-release') },
      stdin: Buffer.from('s\n'),
    });
    return { code: result.exitCode, out: result.stdout.toString() + result.stderr.toString() };
  };
  const file = (name: string) => {
    writeFileSync(join(dir, name), 'paquete');
    return join(dir, name);
  };
  const sudo = () => readFileSync(join(home, 'sudo.log'), 'utf8');
  return { run, file, sudo };
}

const rpm = `case "$*" in
  *'%{NAME} %{ARCH}'*) printf 'kiub-app x86_64' ;;
  -qp*) printf 1.0.1 ;;
  -qf*) printf kiub-app ;;
  *) exit 1 ;;
esac`;
const pacman = `case "$1" in
  -Qp) echo 'kiubapp 1.0.1-1' ;;
  -Qqo) echo kiubapp ;;
  *) exit 1 ;;
esac`;

describe('kiubapp.sh en otras distribuciones', () => {
  test('Fedora instala el .rpm con dnf y lo quita', () => {
    const fedora = machine('ID=fedora\n', { rpm, dnf: 'exit 0' });
    expect(fedora.run(['install', fedora.file('KiubApp-1.0.1-1.x86_64.rpm')]).out).toContain('1.0.1 instalado');
    expect(fedora.sudo()).toContain('dnf install -y ');
    expect(fedora.run(['uninstall']).code).toBe(0);
    expect(fedora.sudo()).toContain('dnf remove -y kiub-app');
  });

  test('openSUSE usa zypper', () => {
    const suse = machine('ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n', { rpm, zypper: 'exit 0' });
    expect(suse.run(['install', suse.file('KiubApp-1.0.1-1.x86_64.rpm')]).code).toBe(0);
    expect(suse.sudo()).toContain('zypper --non-interactive install --force --allow-unsigned-rpm ');
  });

  test('Manjaro instala el paquete de Arch con pacman -U y lo quita', () => {
    const manjaro = machine('ID=manjaro\nID_LIKE=arch\n', { pacman });
    const name = 'kiubapp-1.0.1-1-x86_64.pkg.tar.zst';
    expect(manjaro.run(['install', manjaro.file(name)]).out).toContain('1.0.1 instalado');
    expect(manjaro.sudo()).toContain('pacman -U --noconfirm ');
    expect(manjaro.run(['uninstall']).code).toBe(0);
    expect(manjaro.sudo()).toContain('pacman -R --noconfirm kiubapp');
  });

  test('en Arch con el paquete antiguo avisa y deja que pacman lo sustituya', () => {
    const old = `case "$1 $2" in
  '-Qq whatsapp-app-nativo') echo whatsapp-app-nativo ;;
  '-Qp '*) echo 'kiubapp 1.1.0-1' ;;
  *) exit 1 ;;
esac`;
    const arch = machine('ID=arch\n', { pacman: old });
    const result = arch.run(['install', arch.file('kiubapp-1.1.0-1-x86_64.pkg.tar.zst')]);
    expect(result.out).toContain('whatsapp-app-nativo');
    expect(result.out).toContain('Tus datos se conservan');
    expect(arch.sudo()).toContain('pacman -U --noconfirm --ask=4 ');
    expect(arch.sudo()).not.toContain('pacman -R');
  });

  test('en Arch sin el paquete antiguo no responde a los conflictos por su cuenta', () => {
    const arch = machine('ID=arch\n', { pacman });
    arch.run(['install', arch.file('kiubapp-1.0.1-1-x86_64.pkg.tar.zst')]);
    expect(arch.sudo()).not.toContain('--ask');
  });

  test('un .rpm no se instala donde no hay dnf ni zypper', () => {
    const arch = machine('ID=arch\n', { pacman });
    const result = arch.run(['install', arch.file('KiubApp-1.0.1-1.x86_64.rpm')]);
    expect(result.code).not.toBe(0);
    expect(result.out).toContain('no usa dnf ni zypper');
  });
});
