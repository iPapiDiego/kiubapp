import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { clearChatAvatars, loadChatAvatar } from '../../src/scripts/chat-avatar';
import { MediaPager, type MediaPageSnapshot } from '../../src/scripts/media-pagination';
import { watchSectionData } from '../../src/scripts/section-lifecycle';
import { createStaleValue } from '../../src/scripts/stale-value';
import { keepViewed } from '../../src/scripts/status-logic';
import type { GalleryResult, Message, WaStatusGroup } from '../../src/types/wa';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const page = (ids: string[], next: string | null = null): GalleryResult => ({
  items: ids.map((id) => ({ message: { id } as Message })),
  next_before: next,
});
const ids = (snapshot: MediaPageSnapshot) => snapshot.messages.map((m) => m.id);

async function loadedPager(pages: () => Promise<GalleryResult>) {
  const seen: MediaPageSnapshot[] = [];
  const pager = new MediaPager(pages, (next) => seen.push(next));
  await pager.loadFirst();
  seen.length = 0;
  return { pager, seen };
}

describe('segunda visita: se relee sin vaciar', () => {
  test('refresh conserva la lista hasta que llega la nueva', async () => {
    let answer = Promise.resolve(page(['a', 'b']));
    const { pager, seen } = await loadedPager(() => answer);
    const late = deferred<GalleryResult>();
    answer = late.promise;
    const done = pager.refresh();
    expect(ids(pager.snapshot)).toEqual(['a', 'b']);
    expect(pager.snapshot.loading).toBe(false);
    expect(pager.refresh()).toBe(done);
    late.resolve(page(['c', 'a', 'b']));
    expect(await done).toBe(true);
    expect(seen.every((s) => s.messages.length > 0 && !s.loading)).toBe(true);
    expect(ids(pager.snapshot)).toEqual(['c', 'a', 'b']);
  });

  test('relee las páginas que ya se veían y un fallo deja lo anterior', async () => {
    const calls: (string | null)[] = [];
    let fail = false;
    const pager = new MediaPager(async (before) => {
      calls.push(before);
      if (fail) throw new Error('sin sidecar');
      return before ? page(['b']) : page(['a'], 'x');
    });
    await pager.loadFirst();
    await pager.loadMore();
    calls.length = 0;
    expect(await pager.refresh()).toBe(true);
    expect(calls).toEqual([null, 'x']);
    fail = true;
    expect(await pager.refresh()).toBe(false);
    expect(ids(pager.snapshot)).toEqual(['a', 'b']);
    expect(pager.snapshot.error).toBe(false);
  });

  test('una respuesta que llega tras bloquear no repuebla', async () => {
    let answer = Promise.resolve(page(['a']));
    const { pager } = await loadedPager(() => answer);
    const late = deferred<GalleryResult>();
    answer = late.promise;
    const done = pager.refresh();
    pager.reset();
    late.resolve(page(['a']));
    expect(await done).toBe(false);
    expect(ids(pager.snapshot)).toEqual([]);
  });
});

describe('último valor en memoria', () => {
  test('se ve el anterior mientras carga, comparte petición y descarta lo vaciado', async () => {
    let next = deferred<number>();
    let calls = 0;
    const value = createStaleValue(() => { calls += 1; return next.promise; });
    const first = value.refresh();
    expect(value.refresh()).toBe(first);
    next.resolve(1);
    expect(await first).toBe(1);
    next = deferred<number>();
    const second = value.refresh();
    expect(value.peek()).toBe(1);
    value.clear();
    next.resolve(2);
    expect(await second).toBeNull();
    expect(value.peek()).toBeNull();
    expect(calls).toBe(2);
  });
});

describe('cuándo se suelta cada sección', () => {
  function setup(busy = () => false) {
    const target = new EventTarget();
    const log: string[] = [];
    const queued: (() => unknown)[] = [];
    let saver: (saving: boolean) => void = () => {};
    let ready = true;
    const life = watchSectionData({
      section: 'calls',
      release: () => log.push('release'),
      unload: () => log.push('unload'),
      busy,
      restore: () => log.push('restore'),
      revalidate: () => log.push('revalidate'),
      isReady: () => ready,
      target,
      onSaver: (listener) => { saver = listener; return () => {}; },
      queue: (task) => queued.push(task),
    });
    const emit = (type: string, detail: unknown) => target.dispatchEvent(new CustomEvent(type, { detail }));
    return {
      settings: () => emit('shell-view-changed', { section: 'calls', panel: 'settings' }),
      state: (state: string) => emit('wa-state-change', { state }),
      life, log, queued,
      enter: (section = 'calls') => emit('shell-view-changed', { section, panel: 'whatsapp' }),
      lock: (locked: boolean) => emit('shell-lock-changed', { locked }),
      save: (value: boolean) => saver(value),
      setReady: (value: boolean) => { ready = value; },
    };
  }

  test('al entrar relee por detrás una sola vez y nunca suelta', () => {
    const s = setup();
    s.enter();
    s.enter();
    s.enter('chats');
    s.enter();
    expect(s.log).toEqual(['revalidate', 'revalidate']);
  });

  test('bloquear suelta los datos y entrar bloqueado no pide nada', () => {
    const s = setup();
    s.lock(true);
    s.setReady(false);
    s.enter();
    s.lock(false);
    expect(s.log).toEqual(['release']);
  });

  test('el ahorro conserva la sección abierta y suelta las demás', () => {
    const open = setup();
    open.enter();
    open.save(true);
    expect(open.log).toEqual(['revalidate']);

    const hidden = setup();
    hidden.save(true);
    expect(hidden.life.isReleased()).toBe(true);
    hidden.save(false);
    hidden.queued.forEach((task) => task());
    expect(hidden.log).toEqual(['unload', 'restore']);
  });

  test('el ahorro no toca trabajo a medias ni la sección bajo Ajustes', () => {
    let draft = true;
    const s = setup(() => draft);
    s.save(true);
    s.save(false);
    expect(s.log).toEqual([]);
    draft = false;
    s.enter();
    s.settings();
    s.save(true);
    expect(s.log).toEqual(['revalidate']);
    expect(s.life.isReleased()).toBe(false);
  });

  test('bloquear suelta todo aunque haya trabajo a medias', () => {
    const s = setup(() => true);
    s.save(true);
    s.lock(true);
    expect(s.log).toEqual(['release']);
  });

  test('tras ahorro estando bloqueada, la recarga del desbloqueo no se omite', () => {
    const s = setup();
    s.lock(true);
    s.setReady(false);
    s.save(true);
    s.save(false);
    s.setReady(true);
    s.lock(false);
    // La vista solo recarga al desbloquear si no figura como soltada.
    expect(s.life.isReleased()).toBe(false);
    expect(s.log).toEqual(['release']);
  });

  test('cerrar sesión durante el ahorro no deja la sección como soltada', () => {
    const s = setup();
    s.save(true);
    s.state('logged_out');
    expect(s.life.isReleased()).toBe(false);
  });

  test('bloqueada durante el ahorro no se restaura', () => {
    const s = setup();
    s.save(true);
    s.lock(true);
    s.setReady(false);
    s.save(false);
    s.queued.forEach((task) => task());
    expect(s.log).toEqual(['unload', 'release']);
  });
});

describe('fotos de avatar', () => {
  test('la que llega después de vaciar no se guarda', async () => {
    const answers = [deferred<{ png: string }>(), deferred<{ png: string }>()];
    let calls = 0;
    const scope = globalThis as { window?: unknown };
    const before = scope.window;
    scope.window = { __TAURI_INTERNALS__: { invoke: () => answers[calls++]!.promise } };
    try {
      const jid = '34000000000@s.whatsapp.net';
      const first = loadChatAvatar(jid);
      clearChatAvatars();
      answers[0]!.resolve({ png: 'data:image/png;base64,AA' });
      expect(await first).toBeNull();
      const second = loadChatAvatar(jid);
      expect(calls).toBe(2);
      answers[1]!.resolve({ png: 'data:image/png;base64,BB' });
      expect(await second).toBe('data:image/png;base64,BB');
      clearChatAvatars();
    } finally {
      scope.window = before;
      if (before === undefined) delete scope.window;
    }
  });
});

describe('un evento o acción en vivo no se pisa', () => {
  test('un estado ya visto sigue visto aunque la lista sea anterior', () => {
    const list = [{ jid: 'j', name: 'N', items: [{ id: '1', viewed: false }, { id: '2', viewed: false }] }];
    const [group] = keepViewed(list as unknown as WaStatusGroup[], new Set(['j:1']));
    expect(group!.items.map((item) => item.viewed)).toEqual([true, false]);
  });
});

describe('las vistas usan este ciclo', () => {
  const read = (path: string) =>
    readFileSync(new URL(`../../src/components/whatsapp/${path}`, import.meta.url), 'utf8');
  const views = [
    'status/StatusView.svelte', 'calls/CallsView.svelte', 'communities/CommunitiesView.svelte',
    'gallery/GalleryView.svelte', 'starred/StarredView.svelte', 'profile/ProfileView.svelte',
  ];

  test.each(views)('%s suelta, restaura y no vuelve a mostrar carga teniendo datos', (path) => {
    const source = read(path);
    expect(source).toContain('watchSectionData');
    expect(source).toContain('life.stop()');
    // Solo se pone en carga al vaciar, nunca al recargar.
    expect(source).not.toContain('loading = true;\n    void');
    expect(source).not.toContain('if (!hadData) loading = true');
  });

  test('Llamadas numera la recarga de la llamada entrante', () => {
    expect(read('calls/CallsView.svelte')).toContain('if (seq === loadSeq) {');
  });
});
