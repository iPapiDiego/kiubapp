/** Comunidades local-first con runtime nativo simulado. */
import { afterEach, describe, expect, test } from 'bun:test';
import { invokeOverrides, overrideInvoke } from '../two-panes-ui/mount';
import { compileComponent, settle } from '../svelte-script-harness';
import { communityListSummary } from '../../../src/scripts/communities-logic';

const DUMMY = 'data:text/javascript,export default function Dummy(){}';
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const COMMUNITY = {
  jid: '10@g.us', name: 'Costa Brava', avatar_available: null, member_count: null,
  groups: [
    { jid: 'g1@g.us', name: 'Avisos', last: null, is_announcement: true },
    { jid: 'g2@g.us', name: 'Calas', last: null, is_announcement: false },
  ],
};
const COMPLETE = {
  jid: '10@g.us', name: 'Costa Brava', avatar_available: false, member_count: 18,
  groups: [
    { jid: 'g1@g.us', name: 'Avisos', last: null, is_announcement: true },
    { jid: 'g2@g.us', name: 'Calas', last: null, is_announcement: false },
    { jid: 'g3@g.us', name: 'Nuevo', last: null, is_announcement: false },
  ],
};

const storeStub = dataUrl(`
  export function getChatsStore() {
    return {
      get activeChats() { return []; }, get channelChats() { return []; },
      get communityChats() { return []; }, get archivedChats() { return []; },
      get communitiesUnreadTotal() { return 0; },
      start() { return () => {}; },
    };
  }
`);
const stubs = {
  '../../../scripts/chats-store.svelte': storeStub,
  '../../../scripts/rail-totals': dataUrl('export function publishRailTotal() {}'),
  '../../../scripts/background-saver': dataUrl('export function startVisibleClock() { return () => {}; }'),
  '../../../scripts/media-data': dataUrl('export const clearMediaCaches = () => {}; export const isShellReady = () => true;'),
  // Al conectar (transición desde otro estado) avisa como el módulo real: un solo reintento.
  '../../../scripts/account-reset': dataUrl(`
    export const accountGeneration = () => 1;
    export function onAccountChange(fn) {
      let state = 'connecting';
      const on = (event) => {
        const next = event?.detail?.state;
        if (next === 'connected' && state !== 'connected') {
          fn({ type: 'reload', reason: 'connected', generation: 1 });
        }
        if (typeof next === 'string') state = next;
      };
      window.addEventListener('wa-state-change', on);
      return () => window.removeEventListener('wa-state-change', on);
    }
  `),
  './CommunitiesList.svelte': DUMMY,
};
const viewComponent = await compileComponent<Record<string, never>>(
  'src/components/whatsapp/communities/CommunitiesView.svelte',
  `({
    get loading() { return loading; }, get error() { return error; },
    get communities() { return communities; }, get selectedGroupJid() { return selectedGroupJid; },
    retry: () => {
      const fn = (typeof refreshRemote === 'function') ? refreshRemote : null;
      if (fn) void fn();
    },
  })`,
  stubs,
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const stops: Array<{ stop(): void }> = [];
const globalWindow = globalThis as unknown as {
  window: EventTarget; dispatchEvent: (event: Event) => boolean;
};

afterEach(() => {
  stops.splice(0).forEach((view) => view.stop());
  invokeOverrides.clear();
});

describe('Comunidades: árbol local al instante y red detrás', () => {
  test('local sustituye al esqueleto; la completa actualiza sin perder selección ni repetir peticiones', async () => {
    const calls: Array<{ localOnly?: unknown }> = [];
    const local = deferred<any>();
    const full = deferred<any>();
    overrideInvoke('wa_communities_list', (args) => {
      calls.push({ localOnly: args.localOnly });
      return args.localOnly ? local.promise : full.promise;
    });
    const view = viewComponent({});
    stops.push(view);
    await settle();
    expect(calls).toEqual([{ localOnly: true }]);
    expect((view.read() as any).loading).toBe(true);
    local.resolve({ partial: true, communities: [COMMUNITY] });
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ localOnly: undefined });
    expect((view.read() as any).loading).toBe(false);
    expect((view.read() as any).error).toBe('');
    expect((view.read() as any).communities).toEqual([COMMUNITY]);
    expect(communityListSummary((view.read() as any).communities[0])).toBe('Avisos · 2 grupos');
    expect(communityListSummary((view.read() as any).communities[0])).not.toContain('0 miembros');

    globalWindow.window.dispatchEvent(new CustomEvent('shell-open-chat', { detail: { chatJid: 'g1@g.us' } }));
    await settle();
    expect((view.read() as any).selectedGroupJid).toBe('g1@g.us');

    full.resolve([COMPLETE]);
    await settle();
    expect((view.read() as any).communities).toEqual([COMPLETE]);
    expect((view.read() as any).communities[0].member_count).toBe(18);
    expect((view.read() as any).selectedGroupJid).toBe('g1@g.us');
    expect((view.read() as any).loading).toBe(false);
    expect((view.read() as any).error).toBe('');
    expect(calls).toHaveLength(2);
  });

  test('sin red conserva el árbol local, no reintenta en bucle y reintenta al conectar o pulsar Reintentar', async () => {
    const calls: Array<{ localOnly?: unknown }> = [];
    const local = deferred<any>();
    const full1 = deferred<any>();
    let fullDeferred = deferred<any>();
    overrideInvoke('wa_communities_list', (args) => {
      calls.push({ localOnly: args.localOnly });
      if (args.localOnly) return local.promise;
      if (calls.filter((call) => !call.localOnly).length === 1) return full1.promise;
      return fullDeferred.promise;
    });
    const view = viewComponent({});
    stops.push(view);
    await settle();
    local.resolve({ partial: true, communities: [COMMUNITY] });
    await settle();
    expect(calls).toHaveLength(2);
    full1.reject(new Error('offline'));
    await settle();
    expect((view.read() as any).communities).toEqual([COMMUNITY]);
    expect((view.read() as any).loading).toBe(false);
    expect((view.read() as any).error).not.toBe('');
    await settle();
    await new Promise((done) => setTimeout(done, 160));
    expect(calls).toHaveLength(2);

    fullDeferred = deferred<any>();
    (view.read() as any).retry();
    await settle();
    expect(calls).toHaveLength(3);
    fullDeferred.resolve([COMPLETE]);
    await settle();
    expect((view.read() as any).communities).toEqual([COMPLETE]);
    expect((view.read() as any).error).toBe('');

    fullDeferred = deferred<any>();
    globalWindow.window.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
    await settle();
    expect(calls).toHaveLength(4);
    fullDeferred.resolve([{ ...COMPLETE, member_count: 19 }]);
    await settle();
    expect((view.read() as any).communities[0].member_count).toBe(19);
    expect((view.read() as any).error).toBe('');
  });
});
