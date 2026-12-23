import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, '../../scripts/check-version.sh');

function run(lockVersion: string): number | null {
  const dir = mkdtempSync(join(tmpdir(), 'wa-version-'));
  mkdirSync(join(dir, 'src-tauri'));
  const json = '{\n  "version": "1.0.0"\n}\n';
  writeFileSync(join(dir, 'package.json'), json);
  writeFileSync(join(dir, 'src-tauri/tauri.conf.json'), json);
  writeFileSync(join(dir, 'src-tauri/Cargo.toml'), '[package]\nname = "app"\nversion = "1.0.0"\n');
  writeFileSync(
    join(dir, 'src-tauri/Cargo.lock'),
    `[[package]]\nname = "otro"\nversion = "1.0.0"\n\n[[package]]\nname = "app"\nversion = "${lockVersion}"\n`,
  );
  const result = Bun.spawnSync(['bash', script, 'v1.0.0'], { env: { ...process.env, WA_ROOT: dir } });
  rmSync(dir, { recursive: true, force: true });
  return result.exitCode;
}

describe('check-version.sh y Cargo.lock', () => {
  test('acepta el lock al día y rechaza el atrasado', () => {
    expect(run('1.0.0')).toBe(0);
    expect(run('0.9.0')).toBe(1);
  });
});
