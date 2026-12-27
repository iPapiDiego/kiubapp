/** fotos de perfil: un oyente global, cambio por JID, sin parpadeo y URL liberadas. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  emit, invokeOverrides, listenerCount, mount, overrideInvoke, wait,
} from '../two-panes-ui/mount';
import { compileComponent, settle } from '../svelte-script-harness';

const DUMMY = 'data:text/javascript,export default function Dummy(){}';
const PNGS = (n: string) => `data:image/png;base64,${n}`;

const revoked: string[] = [];
const realRevoke = URL.revokeObjectURL;
(URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL = (url: string) => {
  revoked.push(url);
};

const { loadChatAvatar, subscribeChatAvatar, subscribeAvatarRefresh, clearChatAvatars } = await import('../../../src/scripts/chat-avatar');
const { startBackgroundSaver } = await import('../../../src/scripts/background-saver');

interface Store {
  calls: Record<string, number>;
  initial: Record<string, string | null>;
  queues: Map<string, Array<Promise<unknown>>>;
  enqueue(jid: string, response: unknown): void;
  next(jid: string, response: unknown): void;
}

function avatarStore(initial: Record<string, string | null> = {}): Store {
  const calls: Record<string, number> = {};
  const queues = new Map<string, Array<Promise<unknown>>>();
  const handler = (args: any, cmd: string) => {
    const jid = String(args?.jid ?? '');
    const key = `${cmd}:${jid}`;
    calls[key] = (calls[key] ?? 0) + 1;
    const queue = queues.get(key);
    if (queue && queue.length > 0) return queue.shift();
    return { png: initial[jid] ?? null };
  };
  overrideInvoke('wa_chat_avatar', (args) => handler(args, 'thumb'));
  overrideInvoke('wa_chat_avatar_full', (args) => handler(args, 'full'));
  return {
    calls, initial, queues,
    enqueue(jid, response) {
      for (const cmd of ['thumb', 'full']) {
        const key = `${cmd}:${jid}`;
        const queue = queues.get(key) ?? [];
        queue.push(Promise.resolve(response));
        queues.set(key, queue);
      }
    },
    next(jid, response) {
      for (const cmd of ['thumb', 'full']) {
        const key = `${cmd}:${jid}`;
        const queue = queues.get(key) ?? [];
        queue.push(Promise.resolve(response));
        queues.set(key, queue);
      }
    },
  };
}

const stops: Array<{ stop(): void }> = [];
const unsubs: Array<() => void> = [];
const globalWindow = globalThis as unknown as { window: EventTarget };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

/** Entra y sale del ahorro real (mismo singleton de background-saver) sin esperar 3 minutos. */
async function withSaver<T>(run: () => Promise<T> | T): Promise<T> {
  const doc = globalThis.document as unknown as { visibilityState: string; dispatchEvent(e: Event): boolean };
  const realSetTimeout = globalThis.setTimeout;
  let timer: (() => void) | null = null;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === 180_000) { timer = fn; return 1 as unknown as ReturnType<typeof setTimeout>; }
    return realSetTimeout(fn, ms);
  }) as unknown as typeof setTimeout;
  const stop = startBackgroundSaver();
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  globalThis.setTimeout = realSetTimeout;
  try {
    if (timer) (timer as () => void)();
    return await run();
  } finally {
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    stop();
  }
}

afterEach(() => {
  stops.splice(0).forEach((view) => view.stop());
  unsubs.splice(0).forEach((stop) => stop());
  invokeOverrides.clear();
  clearChatAvatars();
  revoked.length = 0;
});

describe('chat-avatar global', () => {
  test('un solo oyente global, caché por JID y suscripción con valor inmediato', async () => {
    const store = avatarStore({ a: PNGS('AA'), b: PNGS('BB') });
    expect(listenerCount('wa://avatar-changed')).toBe(1);
    const one = loadChatAvatar('a');
    const same = loadChatAvatar('a');
    expect(same).toBe(one);
    expect(await one).toBe(PNGS('AA'));
    expect(await loadChatAvatar('a')).toBe(PNGS('AA'));
    expect(store.calls['thumb:a']).toBe(1);
    expect(await loadChatAvatar('b')).toBe(PNGS('BB'));
    const seen: Array<string | null> = [];
    unsubs.push(subscribeChatAvatar('a', (png) => seen.push(png)));
    expect(seen).toEqual([PNGS('AA')]);
    expect(listenerCount('wa://avatar-changed')).toBe(1);
  });

  test('el evento invalida solo su JID y cambia la foto sin pasar por null ni parpadear', async () => {
    const store = avatarStore({ a: PNGS('A1'), b: PNGS('B1') });
    expect(await loadChatAvatar('a')).toBe(PNGS('A1'));
    expect(await loadChatAvatar('b')).toBe(PNGS('B1'));
    const seenA: Array<string | null> = [];
    const seenB: Array<string | null> = [];
    unsubs.push(subscribeChatAvatar('a', (png) => seenA.push(png)));
    unsubs.push(subscribeChatAvatar('b', (png) => seenB.push(png)));
    seenA.length = 0;
    seenB.length = 0;

    const gate = deferred<unknown>();
    const key = 'thumb:a';
    store.queues.set(key, [gate.promise]);
    store.queues.set('full:a', [gate.promise]);
    emit('wa://avatar-changed', { jid: 'a' });
    await settle();
    expect(store.calls['thumb:a']).toBe(2);
    expect(store.calls['thumb:b']).toBe(1);
    expect(seenA).toEqual([]);
    expect(seenB).toEqual([]);
    expect(await loadChatAvatar('b')).toBe(PNGS('B1'));
    expect(store.calls['thumb:b']).toBe(1);

    gate.resolve({ png: PNGS('A2') });
    await settle();
    expect(seenA).toEqual([PNGS('A2')]);
    expect(seenB).toEqual([]);
    expect(await loadChatAvatar('a')).toBe(PNGS('A2'));

    // La quitaron: null explícito y las iniciales (sin conservar la vieja).
    store.next('a', { png: null });
    emit('wa://avatar-changed', { jid: 'a' });
    await settle();
    expect(seenA).toEqual([PNGS('A2'), null]);
    expect(await loadChatAvatar('a')).toBeNull();

    // Una respuesta vieja de un refresco superado no pisa la nueva.
    const oldRefresh = deferred<unknown>();
    const newRefresh = deferred<unknown>();
    store.queues.set('thumb:a', [oldRefresh.promise, newRefresh.promise]);
    store.queues.set('full:a', [oldRefresh.promise, newRefresh.promise]);
    emit('wa://avatar-changed', { jid: 'a' });
    emit('wa://avatar-changed', { jid: 'a' });
    await settle();
    oldRefresh.resolve({ png: PNGS('VIEJA') });
    await settle();
    expect(seenA.at(-1)).toBeNull();
    newRefresh.resolve({ png: PNGS('NUEVA') });
    await settle();
    expect(await loadChatAvatar('a')).toBe(PNGS('NUEVA'));
    expect(seenA.at(-1)).toBe(PNGS('NUEVA'));
    expect(listenerCount('wa://avatar-changed')).toBe(1);
  });

  test('libera URL de objeto al reemplazar, desalojar, vaciar, bloquear y cerrar sesión', async () => {
    const store = avatarStore({});
    overrideInvoke('wa_chat_avatar', (args) => {
      const jid = String(args?.jid ?? '');
      store.calls[`blob:${jid}`] = (store.calls[`blob:${jid}`] ?? 0) + 1;
      const queue = store.queues.get(`blob:${jid}`);
      if (queue && queue.length > 0) return queue.shift();
      return { png: `blob:${jid}` };
    });
    await loadChatAvatar('u1');
    expect(revoked).not.toContain('blob:u1');
    store.queues.set('blob:u1', [Promise.resolve({ png: 'blob:u1b' })]);
    emit('wa://avatar-changed', { jid: 'u1' });
    await settle();
    expect(await loadChatAvatar('u1')).toBe('blob:u1b');
    expect(revoked).toContain('blob:u1');

    const seen: Array<string | null> = [];
    unsubs.push(subscribeChatAvatar('u1', (png) => seen.push(png)));
    seen.length = 0;
    clearChatAvatars();
    expect(revoked).toContain('blob:u1b');
    expect(seen).toEqual([null]);
    await loadChatAvatar('u1');
    expect(store.calls['blob:u1']).toBe(3);

    globalWindow.window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    expect(revoked.at(-1)).toBe('blob:u1');
    await loadChatAvatar('u1');
    expect(store.calls['blob:u1']).toBe(4);

    globalWindow.window.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'logged_out' } }));
    expect(revoked.at(-1)).toBe('blob:u1');
    await loadChatAvatar('u1');
    expect(store.calls['blob:u1']).toBe(5);

    await loadChatAvatar('u2');
    clearChatAvatars();
    expect(revoked).toContain('blob:u2');
  });

  test('el tope de caché desaloja y libera la URL más antigua', async () => {
    const initial: Record<string, string | null> = {};
    for (let i = 0; i < 513; i += 1) initial[`l${i}`] = `blob:l${i}`;
    avatarStore(initial);
    for (let i = 0; i < 513; i += 1) await loadChatAvatar(`l${i}`);
    expect(revoked).toContain('blob:l0');
    expect(revoked).not.toContain('blob:l512');
  });
});

describe('ahorro en segundo plano', () => {
  test('suelta solo lo que nadie muestra, conserva lo visible sin avisar y no repite peticiones al volver', async () => {
    const store = avatarStore({ vis: PNGS('V1'), ref: PNGS('R1'), hidden: PNGS('H1'), gone: PNGS('G1') });
    await loadChatAvatar('vis'); await loadChatAvatar('ref');
    await loadChatAvatar('hidden'); await loadChatAvatar('gone');
    const seenVis: Array<string | null> = [];
    const seenRef: Array<string | null> = [];
    unsubs.push(subscribeChatAvatar('vis', (png) => seenVis.push(png)));
    unsubs.push(subscribeAvatarRefresh('ref', () => {}));
    unsubs.push(subscribeChatAvatar('ref', (png) => seenRef.push(png)));
    seenVis.length = 0; seenRef.length = 0;
    const pendingGate = deferred<unknown>();
    store.queues.set('thumb:pending', [pendingGate.promise]);
    const pendingLoad = loadChatAvatar('pending');
    const before = { ...store.calls };

    await withSaver(async () => {
      // Nada visible pierde su foto ni recibe null; lo oculto se suelta.
      expect(seenVis).toEqual([]);
      expect(seenRef).toEqual([]);
      expect(store.calls['thumb:vis']).toBe(before['thumb:vis']);
      expect(store.calls['thumb:ref']).toBe(before['thumb:ref']);
      expect(await loadChatAvatar('vis')).toBe(PNGS('V1'));
      expect(store.calls['thumb:vis']).toBe(before['thumb:vis']);
      expect(await loadChatAvatar('ref')).toBe(PNGS('R1'));
      expect(store.calls['thumb:ref']).toBe(before['thumb:ref']);
      // Una respuesta tardía de lo que no se muestra no repuebla la caché.
      pendingGate.resolve({ png: PNGS('P1') });
      await pendingLoad;
      await settle();
    });
    // Al volver no se piden otra vez las visibles; las ocultas sí al pedirlas.
    expect(seenVis).toEqual([]);
    expect(seenRef).toEqual([]);
    expect(store.calls['thumb:vis']).toBe(before['thumb:vis']);
    expect(store.calls['thumb:ref']).toBe(before['thumb:ref']);
    await loadChatAvatar('hidden');
    expect(store.calls['thumb:hidden']).toBe(2);
    await loadChatAvatar('gone');
    expect(store.calls['thumb:gone']).toBe(2);
    await loadChatAvatar('pending');
    expect(store.calls['thumb:pending']).toBe(2);
  });

  test('en ahorro revoca solo las URLs de lo no visible; bloqueo y cierre de sesión lo borran todo', async () => {
    const store = avatarStore({});
    overrideInvoke('wa_chat_avatar', (args) => {
      const jid = String(args?.jid ?? '');
      const key = `blob:${jid}`;
      store.calls[key] = (store.calls[key] ?? 0) + 1;
      return { png: key };
    });
    await loadChatAvatar('keep');
    await loadChatAvatar('drop');
    const seen: Array<string | null> = [];
    unsubs.push(subscribeChatAvatar('keep', (png) => seen.push(png)));
    seen.length = 0;
    await withSaver(async () => {
      expect(revoked).toContain('blob:drop');
      expect(revoked).not.toContain('blob:keep');
      expect(seen).toEqual([]);
    });
    expect(await loadChatAvatar('keep')).toBe('blob:keep');
    expect(store.calls['blob:keep']).toBe(1);
    await loadChatAvatar('after');
    await withSaver(async () => {
      clearChatAvatars();
      expect(revoked).toContain('blob:keep');
      expect(seen).toEqual([null]);
    });
    // Tras el ahorro, bloquear y cerrar sesión siguen borrando todo y avisando.
    const seen2: Array<string | null> = [];
    unsubs.push(subscribeChatAvatar('keep', (png) => seen2.push(png)));
    await loadChatAvatar('keep');
    seen2.length = 0;
    clearChatAvatars();
    expect(revoked.at(-1)).toBe('blob:keep');
    expect(seen2).toEqual([null]);
  });

  test('las fotos visibles de lista, miembros e información sobreviven al ahorro sin iniciales ni IPC nuevo', async () => {
    avatarStore({ rowS: PNGS('RS'), memS: PNGS('MS') });
    const storeState = avatarStore({ rowS: PNGS('RS'), memS: PNGS('MS') });
    storeState.initial.infoS = PNGS('IS');
    overrideInvoke('wa_chat_info', (args) => ({
      jid: args.chatJid, name: 'Info', kind: 'direct', phone_formatted: null, about: 'Hola',
      member_count: null, media_count: 0, starred_count: 0,
    }));
    const observers: Array<() => void> = [];
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
      private cb: (entries: unknown[]) => void;
      constructor(cb: (entries: unknown[]) => void) { this.cb = cb; }
      observe(): void { observers.push(() => this.cb([{ isIntersecting: true }])); }
      disconnect(): void {}
    };
    const rowView = await mount('src/components/whatsapp/ChatRow.svelte', {
      chat: { jid: 'rowS', name: 'Fila', kind: 'direct', unread: 0, pinned: false, muted: false,
        archived: false, favorite: false, last: null },
      now: 0,
    });
    stops.push(rowView);
    observers.forEach((run) => run());
    const memberView = await mount('src/components/whatsapp/info/MemberRow.svelte', {
      member: { jid: 'memS', name: 'Miembro', role: 'member' },
      role: null, height: 52, tabindex: 0, onopen() {}, onfocus() {},
    });
    stops.push(memberView);
    const infoPanel = await compileComponent<{ chat: any }>(
      'src/components/whatsapp/info/ChatInfoPanel.svelte',
      '({ get photo() { return photo; }, get largePhoto() { return largePhoto; } })',
      {
        './InfoActions.svelte': DUMMY, './InfoMedia.svelte': DUMMY, './InfoRows.svelte': DUMMY,
        './CommonGroups.svelte': DUMMY, './GroupSections.svelte': DUMMY, './InfoFiles.svelte': DUMMY,
        './MemberList.svelte': DUMMY, './PersonCard.svelte': DUMMY, '../../ui/Icon.svelte': DUMMY,
      },
    );
    const infoView = infoPanel({
      chat: { jid: 'infoS', name: 'Info', kind: 'direct', last: null, unread: 0, pinned: false,
        archived: false, muted: false, favorite: false },
    });
    stops.push(infoView);
    await wait(180);
    await settle();
    expect(rowView.shown('img')[0]?.get('src')).toBe(PNGS('RS'));
    expect(memberView.shown('img')[0]?.get('src')).toBe(PNGS('MS'));
    expect((infoView.read() as any).photo).toBe(PNGS('IS'));
    const snap = { ...storeState.calls };
    await withSaver(async () => {
      expect(rowView.shown('img')[0]?.get('src')).toBe(PNGS('RS'));
      expect(memberView.shown('img')[0]?.get('src')).toBe(PNGS('MS'));
      expect((infoView.read() as any).photo).toBe(PNGS('IS'));
    });
    expect(rowView.shown('img')[0]?.get('src')).toBe(PNGS('RS'));
    expect(memberView.shown('img')[0]?.get('src')).toBe(PNGS('MS'));
    expect((infoView.read() as any).photo).toBe(PNGS('IS'));
    expect(storeState.calls['thumb:rowS']).toBe(snap['thumb:rowS']);
    expect(storeState.calls['thumb:memS']).toBe(snap['thumb:memS']);
    expect(storeState.calls['thumb:infoS']).toBe(snap['thumb:infoS']);
    expect(storeState.calls['full:infoS']).toBe(snap['full:infoS']);
  });
});

describe('las fotos cambian donde se ven', () => {
  test('la fila de la lista cambia la foto sin desaparecer y cae a iniciales si la quitan', async () => {
    const store = avatarStore({ row1: PNGS('R1') });
    const observers: Array<() => void> = [];
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
      private cb: (entries: unknown[]) => void;
      constructor(cb: (entries: unknown[]) => void) { this.cb = cb; }
      observe(): void { observers.push(() => this.cb([{ isIntersecting: true }])); }
      disconnect(): void {}
    };
    const view = await mount('src/components/whatsapp/ChatRow.svelte', {
      chat: {
        jid: 'row1', name: 'Fila', kind: 'direct', unread: 0, pinned: false, muted: false,
        archived: false, favorite: false, last: null,
      },
      now: 0,
    });
    stops.push(view);
    observers.forEach((run) => run());
    await settle();
    expect(view.shown('img')[0]?.get('src')).toBe(PNGS('R1'));
    const gate = deferred<unknown>();
    store.queues.set('thumb:row1', [gate.promise]);
    store.queues.set('full:row1', [gate.promise]);
    emit('wa://avatar-changed', { jid: 'row1' });
    await settle();
    expect(view.shown('img')[0]?.get('src')).toBe(PNGS('R1'));
    gate.resolve({ png: PNGS('R2') });
    await settle();
    expect(view.shown('img')[0]?.get('src')).toBe(PNGS('R2'));
    store.next('row1', { png: null });
    emit('wa://avatar-changed', { jid: 'row1' });
    await settle();
    expect(view.shown('img')).toHaveLength(0);
    expect(listenerCount('wa://avatar-changed')).toBe(1);
  });

  test('la fila de miembro cambia la foto y cae a iniciales si la quitan', async () => {
    const store = avatarStore({ mem1: PNGS('M1') });
    const view = await mount('src/components/whatsapp/info/MemberRow.svelte', {
      member: { jid: 'mem1', name: 'Miembro', role: 'member' },
      role: null, height: 52, tabindex: 0, onopen() {}, onfocus() {},
    });
    stops.push(view);
    await wait(180);
    expect(view.shown('img')[0]?.get('src')).toBe(PNGS('M1'));
    store.next('mem1', { png: PNGS('M2') });
    emit('wa://avatar-changed', { jid: 'mem1' });
    await settle();
    expect(view.shown('img')[0]?.get('src')).toBe(PNGS('M2'));
    store.next('mem1', { png: null });
    emit('wa://avatar-changed', { jid: 'mem1' });
    await settle();
    expect(view.shown('img')).toHaveLength(0);
  });

  test('la información del chat cambia su foto (y la quita) sin pasar por iniciales mientras carga', async () => {
    const store = avatarStore({});
    store.initial.info1 = PNGS('P1');
    overrideInvoke('wa_chat_info', (args) => ({
      jid: args.chatJid, name: 'Info', kind: 'direct', phone_formatted: null, about: 'Hola',
      member_count: null, media_count: 0, starred_count: 0,
    }));
    const infoPanel = await compileComponent<{ chat: any }>(
      'src/components/whatsapp/info/ChatInfoPanel.svelte',
      '({ get photo() { return photo; }, get largePhoto() { return largePhoto; } })',
      {
        './InfoActions.svelte': DUMMY, './InfoMedia.svelte': DUMMY, './InfoRows.svelte': DUMMY,
        './CommonGroups.svelte': DUMMY, './GroupSections.svelte': DUMMY, './InfoFiles.svelte': DUMMY,
        './MemberList.svelte': DUMMY, './PersonCard.svelte': DUMMY, '../../ui/Icon.svelte': DUMMY,
      },
    );
    const view = infoPanel({
      chat: {
        jid: 'info1', name: 'Info', kind: 'direct', last: null, unread: 0, pinned: false,
        archived: false, muted: false, favorite: false,
      },
    });
    stops.push(view);
    await settle();
    expect((view.read() as any).photo).toBe(PNGS('P1'));
    expect((view.read() as any).largePhoto).toBe(true);
    const gate = deferred<unknown>();
    store.queues.set('thumb:info1', [gate.promise]);
    store.queues.set('full:info1', [gate.promise]);
    emit('wa://avatar-changed', { jid: 'info1' });
    await settle();
    expect((view.read() as any).photo).toBe(PNGS('P1'));
    gate.resolve({ png: PNGS('P2') });
    await settle();
    expect((view.read() as any).photo).toBe(PNGS('P2'));
    store.next('info1', { png: null });
    emit('wa://avatar-changed', { jid: 'info1' });
    await settle();
    expect((view.read() as any).photo).toBeNull();
  });
});
