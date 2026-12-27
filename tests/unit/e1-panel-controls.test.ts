/**
 * E1 · casos de interfaz en su propio proceso (los dobles de Tauri/DOM son globales).
 * Un solo caso: `bun test ./tests/fixtures/e1-ui/menu.cases.ts`.
 */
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

describe('E1 · controles de panel', () => {
  test('«Abrir al lado» según chat abierto, Cmd/Ctrl+clic y paleta', () => {
    expect(run('./tests/fixtures/e1-ui/menu.cases.ts')).toBe('');
  }, 70_000);
});
