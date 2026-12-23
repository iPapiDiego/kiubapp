import { describe, expect, test } from 'bun:test';
import type { GalleryResult, Message } from '../../src/types/wa';
import { MediaPager } from '../../src/scripts/media-pagination';

function msg(id: string, timestamp = 1): Message {
  return {
    id,
    chat_jid: '34600000001@s.whatsapp.net',
    sender_jid: '34600000001@s.whatsapp.net',
    sender_name: 'Sofía Martínez',
    from_me: false,
    timestamp,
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
  };
}

function page(ids: string[], next: string | null = null): GalleryResult {
  return { items: ids.map((id) => ({ message: msg(id) })), next_before: next };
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

describe('paginación de multimedia', () => {
  test('carga más de 500 archivos en páginas consecutivas sin tope fijo ni duplicados', async () => {
    const total = 650;
    const loaderCalls: (string | null)[] = [];
    const pager = new MediaPager(async (before) => {
      loaderCalls.push(before);
      const start = before === null ? 0 : Number(before);
      const end = Math.min(total, start + 100);
      const ids = Array.from({ length: end - start }, (_, index) => `m-${start + index}`);
      return page(ids, end < total ? String(end) : null);
    });
    await pager.loadFirst();
    expect(pager.snapshot.messages).toHaveLength(100);
    expect(pager.snapshot.hasMore).toBe(true);
    let guard = 0;
    while (pager.snapshot.hasMore && guard < 20) {
      guard += 1;
      await pager.loadMore();
    }
    expect(guard).toBe(6);
    expect(pager.snapshot.hasMore).toBe(false);
    expect(pager.snapshot.messages).toHaveLength(total);
    expect(new Set(pager.snapshot.messages.map((item) => item.id)).size).toBe(total);
    expect(loaderCalls).toEqual([null, '100', '200', '300', '400', '500', '600']);
  });

  test('descarta duplicados entre páginas y corta si el cursor no avanza', async () => {
    const responses = [
      page(['a', 'b'], 'c1'),
      page(['b', 'c'], 'c1'),
    ];
    let calls = 0;
    const pager = new MediaPager(async () => {
      const response = responses[Math.min(calls, responses.length - 1)]!;
      calls += 1;
      return response;
    });
    await pager.loadFirst();
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b']);
    await pager.loadMore();
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(pager.snapshot.hasMore).toBe(false);
    await pager.loadMore();
    expect(calls).toBe(2);
  });

  test('descarta una respuesta vieja al cambiar de filtro o de chat', async () => {
    const pageTwo = deferred<GalleryResult>();
    const requested: (string | null)[] = [];
    const pager = new MediaPager(async (before) => {
      requested.push(before);
      if (before === null) return page(['a', 'b'], 'c1');
      if (requested.length === 2) return pageTwo.promise;
      return page(['c', 'd'], null);
    });
    await pager.loadFirst();
    const pending = pager.loadMore();
    expect(pager.snapshot.loadingMore).toBe(true);
    pager.setQuery('image|chat-2|');
    expect(pager.snapshot.loadingMore).toBe(false);
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b']);
    pageTwo.resolve(page(['vieja'], null));
    await pending;
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b']);
    expect(pager.snapshot.hasMore).toBe(true);

    await pager.loadMore();
    expect(requested).toEqual([null, 'c1', 'c1']);
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(pager.snapshot.hasMore).toBe(false);
  });

  test('descarta también la primera página en vuelo si cambia el filtro o el chat', async () => {
    const oldFirst = deferred<GalleryResult>();
    let first = true;
    const pager = new MediaPager(async () => {
      if (first) return oldFirst.promise;
      return page(['nuevo'], null);
    });
    const pending = pager.loadFirst();
    expect(pager.snapshot.loading).toBe(true);
    pager.setQuery('fotos|chat-b|');
    expect(pager.snapshot.loading).toBe(false);
    first = false;
    oldFirst.resolve(page(['viejo'], 'c1'));
    await pending;
    expect(pager.snapshot.messages).toHaveLength(0);
    expect(pager.snapshot.loadedOnce).toBe(false);
    await pager.loadFirst();
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['nuevo']);
  });

  test('error al cargar más se queda con Reintentar sin bucle y reintenta la misma página', async () => {
    let failNext = true;
    let calls = 0;
    const pager = new MediaPager(async (before) => {
      calls += 1;
      if (before === null) return page(['a', 'b'], 'c1');
      if (failNext) {
        failNext = false;
        throw new Error('fallo');
      }
      return page(['c', 'd'], null);
    });
    await pager.loadFirst();
    await pager.loadMore();
    expect(pager.snapshot.error).toBe(true);
    expect(pager.snapshot.hasMore).toBe(true);
    expect(pager.snapshot.loadingMore).toBe(false);
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b']);
    const callsAfterError = calls;
    await pager.loadMore();
    expect(calls).toBe(callsAfterError);

    await pager.retry();
    expect(pager.snapshot.error).toBe(false);
    expect(pager.snapshot.hasMore).toBe(false);
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(calls).toBe(3);
  });

  test('error en la primera página también se reintenta desde el inicio', async () => {
    let fail = true;
    const pager = new MediaPager(async () => {
      if (fail) {
        fail = false;
        throw new Error('sin red');
      }
      return page(['a'], 'c1');
    });
    await pager.loadFirst();
    expect(pager.snapshot.error).toBe(true);
    expect(pager.snapshot.messages).toHaveLength(0);
    expect(pager.snapshot.loadedOnce).toBe(false);
    await pager.retry();
    expect(pager.snapshot.error).toBe(false);
    expect(pager.snapshot.loadedOnce).toBe(true);
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['a']);
    expect(pager.snapshot.hasMore).toBe(true);
  });

  test('reset vacía el estado e invalida respuestas en vuelo', async () => {
    const first = deferred<GalleryResult>();
    let call = 0;
    const pager = new MediaPager(async () => {
      call += 1;
      if (call === 1) return first.promise;
      return page(['nuevo'], null);
    });
    const pending = pager.loadFirst();
    expect(pager.snapshot.loading).toBe(true);
    pager.reset();
    expect(pager.snapshot).toMatchObject({ messages: [], loading: false, hasMore: false });
    first.resolve(page(['viejo'], 'c1'));
    await pending;
    expect(pager.snapshot.messages).toHaveLength(0);
    expect(pager.snapshot.loading).toBe(false);
    await pager.loadFirst();
    expect(pager.snapshot.messages.map((item) => item.id)).toEqual(['nuevo']);
  });
});
