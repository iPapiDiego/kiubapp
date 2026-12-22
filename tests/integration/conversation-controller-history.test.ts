import { expect, test } from 'bun:test';

test('controlador: cambiar de chat durante una petición y reconectar limpian el estado', () => {
  const result = Bun.spawnSync(
    ['bun', 'run', 'tests/fixtures/conversation-controller-history.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' },
  );
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('synthetic controller history passed');
});
