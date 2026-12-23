import { expect, test } from 'bun:test';

test('controlador con backend sintético: fallidos, historial y carreras', () => {
  const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/conversation-controller-synthetic.ts'], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('synthetic controller integration passed');
});
