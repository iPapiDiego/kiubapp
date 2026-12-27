import { expect, test } from 'bun:test';

test('controlador: respuestas tardías de primera página y around, y retryFirstPage', () => {
  const result = Bun.spawnSync(
    ['bun', 'run', 'tests/fixtures/conversation-controller-races.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' },
  );
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('controller races passed');
});
