import { expect, test } from 'bun:test';

test('metadatos de chat: 1.200 chats en 3 páginas, deduplicados, reutiliza el store y cancela al bloquear', () => {
  const result = Bun.spawnSync(
    ['bun', 'run', 'tests/fixtures/chat-meta-pages.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
  );
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('chat meta pages passed');
}, 35_000);

test('metadatos de chat: loadChatMeta en $effect no se suscribe al store y la recarga forzada ve nombres nuevos', () => {
  const result = Bun.spawnSync(
    ['bun', 'run', 'tests/fixtures/chat-meta-store-reactivity.ts'],
    { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
  );
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain('chat meta store reactivity passed');
}, 35_000);
