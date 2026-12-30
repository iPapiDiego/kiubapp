/** La voz no espera al enlace pendiente: sale en el acto. */
import { expect, test } from 'bun:test';

test('con un enlace en espera, la nota de voz sale en el acto', () => {
  const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/link-wait-voice.ts'], {
    cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
  });
  expect(result.stderr.toString()).toBe('');
  expect(result.stdout.toString()).toContain('ok voz-no-espera');
}, 20_000);
