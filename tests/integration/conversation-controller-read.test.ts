import { expect, test } from 'bun:test';

for (const platform of ['macos', 'linux']) {
  test(`controlador (${platform}): solo marca leído tras la primera página de la conversación visible`, () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/conversation-controller-read.ts', platform], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('read marking passed');
  });
}
