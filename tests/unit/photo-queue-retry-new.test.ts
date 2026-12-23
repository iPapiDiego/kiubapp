import { expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { PhotoThumbQueue } from '../../src/scripts/media-thumb-queue';
const item = { id: 'synthetic', chat_jid: 'synthetic', kind: 'image', media: { size: 1024 } } as Message;

test('la cola reintenta un fallo tras la espera y conserva el éxito', async () => {
  let calls = 0;
  const queue = new PhotoThumbQueue({ load: async () => ++calls === 1 ? null : { url: 'asset:synthetic', mime: 'image/jpeg' } });
  expect(await queue.enqueue(item)).toBeNull();
  expect(await queue.enqueue(item)).toBe('asset:synthetic');
  expect(calls).toBe(2);
  queue.clear();
});

test('cancelar una tarjeta impide iniciar la descarga compartida', async () => {
  let start: (() => void) | undefined;
  let network = 0;
  const queue = new PhotoThumbQueue({ load: async (_message, shouldStart) => {
    await new Promise<void>((resolve) => { start = resolve; });
    if (shouldStart()) network += 1;
    return null;
  }});
  const request = queue.enqueue(item);
  await Promise.resolve();
  queue.cancel(item);
  start?.();
  expect(await request).toBeNull();
  await Promise.resolve();
  expect(network).toBe(0);
  queue.clear();
});
