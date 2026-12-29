import { expect, test } from 'bun:test';

test('controlador: waiting y system silenciosos sin pendingRead ni huecos (subproceso aislado)', () => {
  const result = Bun.spawnSync(
    [process.execPath, 'test', './tests/fixtures/v2-1d-controller-silent-cases.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
  );
  const output = `${result.stdout.toString()}${result.stderr.toString()}`;
  expect(result.exitCode === 0 ? '' : output).toBe('');
  expect(output).toContain('1 pass');
  expect(output).toContain('v2-1d controller silent cases passed');
}, 35_000);
