/**
 * E1 · flujo real del panel de información con runtime nativo simulado.
 * Corre en su propio proceso: los dobles de Tauri/DOM son globales.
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

describe('E1 · flujo del panel de información', () => {
  test('abrir desde cabecera, menú y paleta; foto; chat_info; cerrar con X, Esc y cambio de chat', () => {
    expect(run('./tests/fixtures/e1-ui/info-flow.cases.ts')).toBe('');
  }, 70_000);
});
