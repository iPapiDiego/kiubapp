import { expect, test } from 'bun:test';

test('controlador: interfaz, bloqueo, cambio de cuenta, borradores, leído, demo y limpieza', () => {
  const result = Bun.spawnSync(
    ['bun', 'run', 'tests/fixtures/conversation-controller-lifecycle.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' },
  );
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('controller lifecycle passed');
});
