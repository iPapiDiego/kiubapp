import { expect, test } from 'bun:test';

test('controlador: eventos en vivo durante la carga, ediciones y presencia', () => {
  const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/conversation-live-events.ts'], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('live events integration passed');
});
