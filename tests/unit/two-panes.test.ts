/**
 * Criterios L1–L7 (dos chats lado a lado). Cada archivo de casos corre en un
 * proceso aparte: sus dobles de `window` y de IPC son globales y contaminarían
 * el resto de la suite según el orden de ejecución.
 * Uno solo: `bun test ./tests/fixtures/two-panes-cases/controller.cases.ts`.
 */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(name: string): { code: number; failures: string } {
  const result = Bun.spawnSync(
    [process.execPath, 'test', `./tests/fixtures/two-panes-cases/${name}.cases.ts`],
    { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
  );
  const output = result.stderr.toString() + result.stdout.toString();
  const failures = output.split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n');
  return { code: result.exitCode ?? 1, failures };
}

describe('3e · dos chats lado a lado', () => {
  for (const [name, title] of [
    ['single', 'con un solo panel nada cambia'],
    ['controller', 'envío, borradores, leídos, avisos y cierre con dos paneles'],
    ['isolation', 'selección, edición, reenvío, enlaces y llamadas por chat'],
    ['composer', 'pegar va al chat del cuadro'],
    ['voice', 'grabar es de un solo panel'],
  ] as const) {
    test(title, () => {
      const result = run(name);
      expect(result.code === 0 ? '' : result.failures).toBe('');
    }, 40_000);
  }
});
