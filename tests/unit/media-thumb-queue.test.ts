import { describe, expect, test } from 'bun:test';
import type { MediaSource, Message } from '../../src/types/wa';
import {
  PHOTO_AUTO_MAX_BYTES,
  PHOTO_AUTO_MAX_CONCURRENT,
  PhotoThumbQueue,
  isPhotoAutoDownload,
} from '../../src/scripts/media-thumb-queue';

function photo(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: '34600000001@s.whatsapp.net',
    sender_jid: '34600000001@s.whatsapp.net',
    sender_name: 'Sofía Martínez',
    from_me: false,
    timestamp: 1,
    kind: 'image',
    text: null,
    caption: null,
    media: {
      mime: 'image/jpeg',
      size: 1200,
      duration_s: 0,
      file_name: 'foto.jpg',
      has_thumb: true,
    },
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('cola de miniaturas reales', () => {
  test('solo fotos de hasta 5 MB y con tamaño conocido se descargan solas', () => {
    expect(PHOTO_AUTO_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(PHOTO_AUTO_MAX_CONCURRENT).toBe(3);
    expect(isPhotoAutoDownload(photo('ok'))).toBe(true);
    expect(
      isPhotoAutoDownload(
        photo('limite', {
          media: {
            mime: 'image/jpeg',
            size: PHOTO_AUTO_MAX_BYTES,
            duration_s: 0,
            file_name: 'a.jpg',
            has_thumb: true,
          },
        }),
      ),
    ).toBe(true);
    expect(
      isPhotoAutoDownload(
        photo('grande', {
          media: {
            mime: 'image/jpeg',
            size: PHOTO_AUTO_MAX_BYTES + 1,
            duration_s: 0,
            file_name: 'a.jpg',
            has_thumb: true,
          },
        }),
      ),
    ).toBe(false);
    for (const kind of ['video', 'document', 'audio', 'voice', 'sticker'] as const) {
      expect(isPhotoAutoDownload(photo(`no-${kind}`, { kind }))).toBe(false);
    }
    expect(isPhotoAutoDownload(photo('sin', { media: null }))).toBe(false);
    expect(
      isPhotoAutoDownload(
        photo('cero', {
          media: { mime: 'image/jpeg', size: 0, duration_s: 0, file_name: 'a.jpg', has_thumb: true },
        }),
      ),
    ).toBe(false);
  });

  test('limita a 3 descargas simultáneas, deduplica y no descarga videos ni fotos grandes', async () => {
    let calls = 0;
    let active = 0;
    let peak = 0;
    const gates: ReturnType<typeof deferred<MediaSource>>[] = [];
    const queue = new PhotoThumbQueue({
      maxConcurrent: 3,
      load: () => {
        calls += 1;
        active += 1;
        peak = Math.max(peak, active);
        const gate = deferred<MediaSource>();
        gates.push(gate);
        return gate.promise.finally(() => {
          active -= 1;
        });
      },
    });
    const items = Array.from({ length: 5 }, (_, index) => photo(`p${index}`));
    const tasks = items.map((item) => queue.enqueue(item));
    expect(queue.enqueue(items[0]!)).toBe(tasks[0]!);
    expect(await queue.enqueue(photo('video', { kind: 'video' }))).toBeNull();
    expect(
      await queue.enqueue(
        photo('big', {
          media: {
            mime: 'image/jpeg',
            size: PHOTO_AUTO_MAX_BYTES + 1,
            duration_s: 0,
            file_name: 'big.jpg',
            has_thumb: true,
          },
        }),
      ),
    ).toBeNull();
    await flush();
    expect(calls).toBe(3);
    expect(peak).toBe(3);
    expect(queue.snapshot()).toMatchObject({ active: 3, waiting: 2, cached: 0 });

    for (let index = 0; index < items.length; index += 1) {
      let guard = 0;
      while (!gates[index] && guard < 20) {
        guard += 1;
        await flush();
      }
      gates[index]!.resolve({ url: `asset://localhost/${index}.jpg`, mime: 'image/jpeg' });
      await flush();
    }
    const results = await Promise.all(tasks);
    expect(calls).toBe(5);
    expect(peak).toBe(3);
    expect(results.every((url) => typeof url === 'string' && url.startsWith('asset://'))).toBe(true);
    expect(queue.peek(items[0]!)).toBe(results[0]!);
    expect(queue.snapshot()).toMatchObject({ active: 0, waiting: 0, cached: 5 });
    expect(queue.peek(photo('video', { kind: 'video' }))).toBeNull();
  });

  test('cancelar al salir de pantalla quita la tarjeta de la cola y no la descarga', async () => {
    let calls = 0;
    const pending = new Map<string, ReturnType<typeof deferred<MediaSource>>>();
    const queue = new PhotoThumbQueue({
      load: (message) => {
        calls += 1;
        const gate = deferred<MediaSource>();
        pending.set(message.id, gate);
        return gate.promise;
      },
    });
    const items = Array.from({ length: 4 }, (_, index) => photo(`c${index}`));
    const tasks = items.map((item) => queue.enqueue(item));
    await flush();
    expect(calls).toBe(3);
    queue.cancel(items[3]!);
    expect(await tasks[3]).toBeNull();
    for (const gate of pending.values()) {
      gate.resolve({ url: 'asset://localhost/ok.jpg', mime: 'image/jpeg' });
    }
    await flush();
    await Promise.all(tasks.slice(0, 3));
    expect(calls).toBe(3);
    expect(queue.peek(items[3]!)).toBeNull();
    expect(queue.snapshot()).toMatchObject({ active: 0, waiting: 0, cached: 3 });
  });

  test('un fallo se queda en la miniatura y no reintenta en bucle', async () => {
    let calls = 0;
    const queue = new PhotoThumbQueue({
      load: () => {
        calls += 1;
        return Promise.reject(new Error('sin conexión'));
      },
    });
    const item = photo('fallo');
    // Espera creciente (1 s y 2 s) y tope de tres intentos, sin bucle.
    for (let i = 0; i < 4; i += 1) expect(await queue.enqueue(item)).toBeNull();
    expect(calls).toBe(3);
    expect(queue.snapshot().failed).toBe(1);
    expect(queue.peek(item)).toBeNull();
  }, 10_000);

  test('sin conexión no se intenta y no marca la foto como fallida', async () => {
    let calls = 0;
    let online = false;
    const queue = new PhotoThumbQueue({
      isOnline: () => online,
      load: () => {
        calls += 1;
        return Promise.resolve({ url: 'asset://localhost/a.jpg', mime: 'image/jpeg' });
      },
    });
    const item = photo('offline');
    expect(await queue.enqueue(item)).toBeNull();
    expect(calls).toBe(0);
    expect(queue.snapshot().failed).toBe(0);
    online = true;
    expect(await queue.enqueue(item)).toBe('asset://localhost/a.jpg');
    expect(calls).toBe(1);
  });

  test('clear vacía cola, caché y fallos; invalida respuestas en vuelo', async () => {
    let calls = 0;
    const gates: ReturnType<typeof deferred<MediaSource>>[] = [];
    const queue = new PhotoThumbQueue({
      load: () => {
        calls += 1;
        const gate = deferred<MediaSource>();
        gates.push(gate);
        return gate.promise;
      },
    });
    const done = photo('done');
    const doneTask = queue.enqueue(done);
    await flush();
    gates[0]!.resolve({ url: 'asset://localhost/hecho.jpg', mime: 'image/jpeg' });
    expect(await doneTask).toBe('asset://localhost/hecho.jpg');
    expect(queue.peek(done)).toBe('asset://localhost/hecho.jpg');

    const items = Array.from({ length: 4 }, (_, index) => photo(`q${index}`));
    const tasks = items.map((item) => queue.enqueue(item));
    await flush();
    expect(queue.snapshot().active).toBe(3);
    expect(queue.snapshot().waiting).toBe(1);
    expect(queue.snapshot().cached).toBe(1);
    queue.clear();
    expect(queue.snapshot()).toEqual({ active: 0, waiting: 0, cached: 0, failed: 0 });
    expect(queue.peek(done)).toBeNull();
    expect(await Promise.all(tasks)).toEqual([null, null, null, null]);
    for (const gate of gates.slice(1)) {
      gate.resolve({ url: 'asset://localhost/tarde.jpg', mime: 'image/jpeg' });
    }
    await flush();
    expect(gates.length).toBe(4);
    expect(queue.peek(items[0]!)).toBeNull();
    expect(queue.snapshot().cached).toBe(0);
  });
});
