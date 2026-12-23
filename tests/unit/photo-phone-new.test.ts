import { expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { createTaskLimiter, runPhotoDownload } from '../../src/scripts/conversation-media';
import { markPhotoGone, notifyPhoneRequest, photoRetryDelay } from '../../src/scripts/conversation-media-retry';
import { PhotoThumbQueue } from '../../src/scripts/media-thumb-queue';

const photo = (id: string): Message => ({ id, chat_jid: 'synthetic', kind: 'image', media: { size: 1024 } }) as Message;

test('una foto ausente no vuelve a intentarse', () => {
  markPhotoGone(photo('gone'));
  expect(photoRetryDelay(photo('gone'))).toBeNull();
});

test('esperar al teléfono libera la plaza de descarga', async () => {
  const releases: (() => void)[] = [];
  const hold = () => new Promise<void>((resolve) => { releases.push(resolve); });
  const tasks = ['a', 'b', 'c', 'd'].map((id) => runPhotoDownload(photo(id), hold));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(releases.length).toBe(3);
  notifyPhoneRequest('synthetic:a');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(releases.length).toBe(4);
  releases.forEach((release) => release());
  await Promise.all(tasks);
});

test('la plaza liberada no se descuenta dos veces', async () => {
  const limiter = createTaskLimiter(1);
  let running = 0;
  const first = limiter.run(async (release) => { release(); release(); });
  const gates: (() => void)[] = [];
  const next = [0, 1].map(() => limiter.run(() => { running += 1; return new Promise<void>((r) => gates.push(r)); }));
  await first;
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(running).toBe(1);
  gates[0]!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  gates[1]!();
  await Promise.all(next);
});

test('la cola de tarjetas sigue cargando mientras una espera al teléfono', async () => {
  const gates: (() => void)[] = [];
  const queue = new PhotoThumbQueue({
    maxConcurrent: 1,
    load: () => new Promise((resolve) => { gates.push(() => resolve({ url: 'asset:x', mime: 'image/jpeg' })); }),
  });
  const tasks = [queue.enqueue(photo('q1')), queue.enqueue(photo('q2'))];
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(gates.length).toBe(1);
  queue.release('synthetic:q1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(gates.length).toBe(2);
  gates.forEach((open) => open());
  expect(await Promise.all(tasks)).toEqual(['asset:x', 'asset:x']);
  queue.clear();
});
