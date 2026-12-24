import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

test('los paquetes nuevos reemplazan a los anteriores sin chocar archivos', () => {
  const { deb, rpm } = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.linux;
  for (const list of [deb.provides, deb.conflicts, deb.replaces, rpm.provides, rpm.conflicts, rpm.obsoletes]) {
    expect(list).toContain('whats-app');
  }
  const arch = read('packaging/arch/PKGBUILD');
  expect(arch).toContain('pkgname=kiubapp\n');
  for (const field of ['provides', 'conflicts', 'replaces']) {
    expect(arch).toContain(`${field}=('whatsapp-app-nativo')`);
  }
});
