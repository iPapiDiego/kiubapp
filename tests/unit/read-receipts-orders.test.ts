import { expect, test } from 'bun:test';

test('mark_read, «Marcar como leído» y estados llevan la preferencia de lectura', () => {
  const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/read-receipts-orders.ts'], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe' });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
