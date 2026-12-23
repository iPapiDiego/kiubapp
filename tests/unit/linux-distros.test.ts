import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '../../scripts/linux/whatsapp.sh');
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
  *'%{NAME} %{ARCH}'*) printf 'whats-app x86_64' ;;
  -qp*) printf 1.0.1 ;;
  -qf*) printf whats-app ;;
  *) exit 1 ;;
esac`;
const pacman = `case "$1" in
  -Qp) echo 'whatsapp-app-nativo 1.0.1-1' ;;
  -Qqo) echo whatsapp-app-nativo ;;
  *) exit 1 ;;
esac`;

describe('whatsapp.sh en otras distribuciones', () => {
  test('Fedora instala el .rpm con dnf y lo quita', () => {
    const fedora = machine('ID=fedora\n', { rpm, dnf: 'exit 0' });
    expect(fedora.run(['install', fedora.file('WhatsApp-1.0.1-1.x86_64.rpm')]).out).toContain('1.0.1 instalado');
    expect(fedora.sudo()).toContain('dnf install -y ');
    expect(fedora.run(['uninstall']).code).toBe(0);
    expect(fedora.sudo()).toContain('dnf remove -y whats-app');
  });

  test('openSUSE usa zypper', () => {
    const suse = machine('ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n', { rpm, zypper: 'exit 0' });
    expect(suse.run(['install', suse.file('WhatsApp-1.0.1-1.x86_64.rpm')]).code).toBe(0);
    expect(suse.sudo()).toContain('zypper --non-interactive install --force --allow-unsigned-rpm ');
  });

  test('Manjaro instala el paquete de Arch con pacman -U y lo quita', () => {
    const manjaro = machine('ID=manjaro\nID_LIKE=arch\n', { pacman });
    const name = 'whatsapp-app-nativo-1.0.1-1-x86_64.pkg.tar.zst';
    expect(manjaro.run(['install', manjaro.file(name)]).out).toContain('1.0.1 instalado');
    expect(manjaro.sudo()).toContain('pacman -U --noconfirm ');
    expect(manjaro.run(['uninstall']).code).toBe(0);
    expect(manjaro.sudo()).toContain('pacman -R --noconfirm whatsapp-app-nativo');
  });

  test('un .rpm no se instala donde no hay dnf ni zypper', () => {
    const arch = machine('ID=arch\n', { pacman });
    const result = arch.run(['install', arch.file('WhatsApp-1.0.1-1.x86_64.rpm')]);
    expect(result.code).not.toBe(0);
    expect(result.out).toContain('no usa dnf ni zypper');
  });
});
