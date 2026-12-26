import { describe, expect, test } from 'bun:test';

describe('lista de menciones en el compositor', () => {
  test('teclado, IME, filtro, chats directos y borrador entre chats', () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/mentions-composer.ts'], {
      cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe',
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toContain('mentions composer flow passed');
  });
});
