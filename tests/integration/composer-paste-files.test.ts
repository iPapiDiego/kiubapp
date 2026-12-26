import { describe, expect, test } from 'bun:test';

describe('pegar archivos copiados y rescate de texto', () => {
  test('Files gana al texto de Finder, rescata texto y no vacía la bandeja', () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/composer-paste-files.ts'], {
      cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString()).toContain('composer paste files flow passed');
  });
});
