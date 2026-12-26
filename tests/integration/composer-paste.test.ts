import { describe, expect, test } from 'bun:test';

describe('pegar imágenes en el compositor', () => {
  test('añade a la bandeja, respeta texto y bloqueos, y no envía', () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/composer-paste.ts'], {
      cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toContain('composer paste flow passed');
  });
});
