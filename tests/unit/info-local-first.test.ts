/** información de chat y persona local-first (proceso aislado por los dobles globales). */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(file: string): string {
  const result = Bun.spawnSync([process.execPath, 'test', file], {
    cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 60_000,
  });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

describe('información local-first', () => {
  test('ChatInfoPanel y PersonCard: local, completa, fallo, reintento, caché y carreras', () => {
    expect(run('./tests/fixtures/local-first/info-local.cases.ts')).toBe('');
  }, 70_000);
});
