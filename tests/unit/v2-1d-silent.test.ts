import { expect, test } from 'bun:test';

test('filas silenciosas waiting y system con live=false (subproceso aislado)', () => {
  const result = Bun.spawnSync(
    [process.execPath, 'test', './tests/fixtures/v2-1d-silent-cases.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
  );
  const output = `${result.stdout.toString()}${result.stderr.toString()}`;
  expect(result.exitCode === 0 ? '' : output).toBe('');
  expect(output).toContain('4 pass');
  expect(output).toContain('v2-1d silent cases passed');
}, 35_000);
