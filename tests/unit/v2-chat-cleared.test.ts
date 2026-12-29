import { describe, expect, test } from 'bun:test';
import type { GalleryResult, Message } from '../../src/types/wa';
import {
  isChatClearedEvent, isClearedByChatEvent, subscribeChatCleared, withoutClearedMessages,
} from '../../src/scripts/chat-cleared';
import {
  applyCachedChatCleared, ConversationCache,
} from '../../src/scripts/conversation-cache';
import { MediaPager } from '../../src/scripts/media-pagination';
import * as tauriApi from '../../src/lib/tauri';

function msg(id: string, timestamp: number, extra: Partial<Message> = {}): Message {
  return {
    id, chat_jid: 'chat@s.whatsapp.net', sender_jid: 'peer@s.whatsapp.net', sender_name: 'Ana',
    from_me: false, timestamp, kind: 'text', text: id, caption: null, media: null,
    quoted: null, reactions: [], status: null, edited: false, starred: false, ...extra,
  };
}

describe('contrato 2.0.0: evento chat_cleared', () => {
  test('valida el evento y quita no destacados hasta before en paneles, caché y galería', async () => {
    expect(isChatClearedEvent({ chat_jid: 'chat@s.whatsapp.net', before: 100 })).toBe(true);
    for (const bad of [
      null, {}, { chat_jid: '', before: 100 }, { chat_jid: 'x', before: 0 },
      { chat_jid: 'x', before: -1 }, { chat_jid: 'x', before: 1.5 },
      { chat_jid: 'x', before: '100' }, { before: 100 },
    ]) expect(isChatClearedEvent(bad)).toBe(false);

    const event = { chat_jid: 'chat@s.whatsapp.net', before: 100 };
    const old = msg('old', 100);
    const older = msg('older', 50);
    const newer = msg('new', 101);
    const starred = msg('starred', 90, { starred: true });
    const other = msg('other', 80, { chat_jid: 'otro@s.whatsapp.net' });
    expect(isClearedByChatEvent(old, event)).toBe(true);
    expect(isClearedByChatEvent(older, event)).toBe(true);
    expect(isClearedByChatEvent(newer, event)).toBe(false);
    expect(isClearedByChatEvent(starred, event)).toBe(false);
    expect(isClearedByChatEvent(other, event)).toBe(false);
    const list = [older, starred, old, newer, other];
    expect(withoutClearedMessages(list, event).map((item) => item.id)).toEqual(['starred', 'new', 'other']);
    expect(list).toHaveLength(5);

    const cache = new ConversationCache();
    const own = [older, starred, old, newer];
    cache.set('chat@s.whatsapp.net', { messages: own, nextBefore: 'c1' });
    cache.set('otro@s.whatsapp.net', { messages: [other], nextBefore: null });
    applyCachedChatCleared(cache, event);
    expect(cache.get('chat@s.whatsapp.net')?.messages.map((item) => item.id))
      .toEqual(['starred', 'new']);
    expect(cache.get('otro@s.whatsapp.net')?.messages).toHaveLength(1);
    cache.set('chat@s.whatsapp.net', { messages: own, nextBefore: null });
    applyCachedChatCleared(cache, { chat_jid: 'chat@s.whatsapp.net', before: 0 });
    expect(cache.get('chat@s.whatsapp.net')?.messages).toHaveLength(4);

    let snapshot = new MediaPager(async () => ({
      items: [older, starred, old, newer].map((message) => ({ message })), next_before: null,
    })).snapshot;
    const pager = new MediaPager(async () => ({
      items: [older, starred, old, newer].map((message) => ({ message })), next_before: null,
    }), (next) => { snapshot = next; });
    await pager.loadFirst();
    pager.removeMatching((message) => isClearedByChatEvent(message, event));
    expect(snapshot.messages.map((item) => item.id)).toEqual(['starred', 'new']);
    expect(typeof tauriApi.onChatCleared).toBe('function');
  });

  test('la suscripción se limpia al desmontar y los stores la usan con limpieza', async () => {
    const handlers: ((event: { chat_jid: string; before: number }) => void)[] = [];
    let unlisted = 0;
    const stop = subscribeChatCleared((fn) => {
      handlers.push(fn);
      return Promise.resolve(() => { unlisted += 1; });
    }, () => {});
    await Promise.resolve();
    await Promise.resolve();
    handlers[0]?.({ chat_jid: 'chat@s.whatsapp.net', before: 10 });
    stop();
    expect(unlisted).toBe(1);
    handlers[0]?.({ chat_jid: 'chat@s.whatsapp.net', before: 10 });
    expect(unlisted).toBe(1);

    let lateUnlisten = 0;
    let resolveLate: (fn: () => void) => void = () => {};
    const stopLate = subscribeChatCleared(
      () => new Promise<() => void>((resolve) => { resolveLate = resolve; }),
      () => {},
    );
    stopLate();
    resolveLate(() => { lateUnlisten += 1; });
    await Promise.resolve();
    expect(lateUnlisten).toBe(1);

    for (const path of [
      'src/scripts/conversation-events.ts',
      'src/scripts/conversation-cache.ts',
      'src/components/whatsapp/gallery/GalleryView.svelte',
      'src/components/whatsapp/starred/StarredView.svelte',
    ]) {
      const source = await Bun.file(path).text();
      expect(source).toContain('subscribeChatCleared(');
      expect(source).toContain('stopCleared();');
    }
    const lifecycle = await Bun.file('src/scripts/conversation-controller-lifecycle.ts').text();
    expect(lifecycle).toContain('applyChatCleared');
    expect(lifecycle).toContain('withoutClearedMessages');
  });

  test('páginas pedidas antes del vaciado no reintroducen borrados y terminan de cargar', async () => {
    const event = { chat_jid: 'chat@s.whatsapp.net', before: 100 };
    const cleared = (message: Message) => isClearedByChatEvent(message, event);
    const ids = (pager: MediaPager) => pager.snapshot.messages.map((message) => message.id);
    const old = msg('borrado', 50, { kind: 'image' });
    const other = msg('otro', 60, { chat_jid: 'otro@s.whatsapp.net', kind: 'image' });
    const starred = msg('destacado', 70, { starred: true, kind: 'image' });
    const newer = msg('nuevo', 150, { kind: 'image' });
    const current = msg('actual', 200, { kind: 'image' });
    const oldPage: GalleryResult = {
      items: [old, other, starred, newer].map((message) => ({ message })),
      next_before: null,
    };
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((done) => { resolve = done; });
      return { promise, resolve };
    }

    // loadMore en vuelo con mensajes en memoria que no coinciden con el vaciado.
    const morePage = deferred<GalleryResult>();
    const morePager = new MediaPager(async (before) => {
      if (before === null) return { items: [{ message: current }], next_before: 'c1' };
      return morePage.promise;
    });
    await morePager.loadFirst();
    expect(ids(morePager)).toEqual(['actual']);
    const pendingMore = morePager.loadMore();
    expect(morePager.snapshot.loadingMore).toBe(true);
    morePager.removeMatching(cleared);
    expect(ids(morePager)).toEqual(['actual']);
    morePage.resolve(oldPage);
    await pendingMore;
    expect(ids(morePager)).toEqual(['actual', 'otro', 'destacado', 'nuevo']);
    expect(morePager.snapshot).toMatchObject({
      loading: false, loadingMore: false, loadedOnce: true, error: false, hasMore: false,
    });

    // Primera carga en vuelo con la lista aún vacía.
    const firstPage = deferred<GalleryResult>();
    const firstPager = new MediaPager(async () => firstPage.promise);
    const pendingFirst = firstPager.loadFirst();
    expect(firstPager.snapshot.loading).toBe(true);
    expect(firstPager.snapshot.messages).toEqual([]);
    firstPager.removeMatching(cleared);
    firstPage.resolve(oldPage);
    await pendingFirst;
    expect(ids(firstPager)).toEqual(['otro', 'destacado', 'nuevo']);
    expect(firstPager.snapshot).toMatchObject({
      loading: false, loadingMore: false, loadedOnce: true, error: false, hasMore: false,
    });

    // Relectura (refresh) en vuelo tras un vaciado sin coincidencias en memoria.
    const refreshPage = deferred<GalleryResult>();
    let refreshCalls = 0;
    const refreshPager = new MediaPager(async (before) => {
      refreshCalls += 1;
      if (before === null && refreshCalls === 1) {
        return {
          items: [
            { message: current },
            { message: msg('otro-actual', 10, { chat_jid: 'otro@s.whatsapp.net', kind: 'image' }) },
          ],
          next_before: 'c1',
        };
      }
      return refreshPage.promise;
    });
    await refreshPager.loadFirst();
    expect(ids(refreshPager)).toEqual(['actual', 'otro-actual']);
    const pendingRefresh = refreshPager.refresh();
    expect(refreshCalls).toBe(2);
    refreshPager.removeMatching(cleared);
    expect(ids(refreshPager)).toEqual(['actual', 'otro-actual']);
    refreshPage.resolve(oldPage);
    expect(await pendingRefresh).toBe(true);
    expect(ids(refreshPager)).toEqual(['otro', 'destacado', 'nuevo']);
    expect(refreshPager.snapshot).toMatchObject({
      loading: false, loadingMore: false, loadedOnce: true, error: false, hasMore: false,
    });
  });
});
