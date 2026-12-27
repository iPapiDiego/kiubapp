/**
 * Paso 3 de 3e (L1–L6). Cada archivo de casos corre en su propio proceso: sus dobles de
 * Tauri y DOM son globales. Uno solo: `bun test ./tests/fixtures/two-panes-ui-cases/<nombre>.cases.ts`.
 */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(name: string): string {
  const result = Bun.spawnSync([process.execPath, 'test', `./tests/fixtures/two-panes-ui-cases/${name}.cases.ts`],
    { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 60_000 });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n') || 'el proceso falló';
}

describe('3e-3 · interfaz de dos paneles', () => {
  for (const name of ['panel','composer','open']) {
    test(name, () => { expect(run(name)).toBe(''); }, 70_000);
  }
});
