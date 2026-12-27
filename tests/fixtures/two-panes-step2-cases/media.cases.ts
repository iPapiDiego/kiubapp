import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Message } from '../../../src/types/wa';
import { loadHarnessRuntime } from '../composer-harness';

Bun.plugin({ name: 'svelte-runes-media-step2', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible' as 'visible' | 'hidden',
  hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const calls: { name: string; args: unknown[] }[] = [];
const log = (name: string, ...args: unknown[]): void => { calls.push({ name, args }); };
const count = (name: string, predicate?: (...args: unknown[]) => boolean): number =>
  calls.filter((call) => call.name === name && (!predicate || predicate(...call.args))).length;
const empty = { messages: [], next_before: null, pinned: null };
const page = (id: string, jid: string, extra: Partial<Message> = {}): Message => ({
  id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1,
  kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
  status: null, edited: false, starred: false, ...extra,
});

const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    const set = listeners.get(name) ?? new Set();
    set.add(handler);
    listeners.set(name, set);
    return () => {
      set.delete(handler);
      if (set.size === 0) listeners.delete(name);
    };
  },
  emit: async () => {},
}));

const resolvePath = (path: string) => import.meta.resolve(path);
mock.module(resolvePath('../../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async (active?: boolean, batchId?: string, chatJid?: string | null) => {
    log('wa:clearDropped', active, batchId, chatJid);
  },
  waMarkRead: async (jid: string) => { log('wa:markRead', jid); },
  waSetTyping: async (jid: string, typing: boolean) => { log('wa:setTyping', jid, typing); },
  waSubscribePresence: async (jid: string) => { log('wa:subscribePresence', jid); },
  waMessagesList: async ({ chat_jid }: { chat_jid: string }) => ({
    ...empty, messages: [page(`m-${chat_jid}`, chat_jid)],
  }),
  waMessagesAround: async () => empty,
  waMessagesOlder: async () => ({ status: 'empty', messages: [], next_before: null }),
  waSendText: async () => ({ message: page('sent', 'a', { from_me: true, status: 'sent' }) }),
  waEnqueueDropped: async (batchId: string, items: unknown[]) => { log('wa:enqueueDropped', batchId, items); },
  waPickAttachments: async () => ({ files: [], rejected: [], selected: 0 }),
  waRemoveAttachment: async (batchId: string, index: number) => { log('wa:removeAttachment', batchId, index); },
  waRetryAttachment: async () => ({ message: page('retry', 'a') }),
  waSendDropped: async (...args: unknown[]) => {
    log('wa:sendDropped', ...args);
    const clientId = String(args[5] ?? '');
    return {
      message: page(clientId.replaceAll('-', '').toUpperCase(), String(args[1] ?? 'a'), {
        from_me: true, kind: String(args[2] ?? 'text') as Message['kind'], status: 'sent',
      }),
    };
  },
  waStar: async () => {},
  waDiscardAttachment: async () => {},
  waReact: async () => ({}),
}));
mock.module(resolvePath('../../../src/lib/tauri/notifications.ts'), () => ({
  waSetActiveChat: async (jid: string | null) => { log('notif:setActiveChat', jid); },
}));
mock.module(resolvePath('../../../src/lib/tauri/message-actions.ts'), () => ({
  waChatPermissions: async () => ({ admin: false, can_pin: true }),
  waDeleteMessage: async () => {},
  waEditMessage: async () => {},
  waPinMessage: async () => {},
  waMessageInfo: async () => ({}),
}));
mock.module(resolvePath('../../../src/scripts/conversation-events.ts'), () => ({
  startConversationEvents: () => {
    log('events:start');
    return () => log('events:stop');
  },
}));
mock.module(resolvePath('../../../src/scripts/presence.ts'), () => ({
  startPresence: () => { log('presence:start'); return () => log('presence:stop'); },
}));
mock.module(resolvePath('../../../src/scripts/conversation-drafts.ts'), () => ({
  createConversationDrafts: () => ({
    get: () => '', set: () => {}, clear: () => {}, clearAll: () => {}, open: () => {},
    connected: () => {}, flush: () => {}, flushAll: () => {}, start: () => {}, dispose: () => {},
  }),
}));
mock.module(resolvePath('../../../src/scripts/failed-attachment-ui.ts'), () => ({
  createFailedAttachmentUi: () => ({
    open: () => {}, invalidate: () => {}, upsert: () => {}, status: () => {}, start: () => {}, stop: () => {},
  }),
}));
mock.module(resolvePath('../../../src/scripts/account-reset.ts'), () => ({
  onAccountChange: () => () => {},
}));

const bus = await import('../../../src/scripts/conversation-bus.ts');
const { createConversationController } = await import('../../../src/scripts/conversation-controller.svelte.ts');
const { mediaUi, clearMediaUi, clearDropped, droppedFor, setDroppedFor } =
  await import('../../../src/scripts/conversation-media-state.svelte.ts');
const runtime = await loadHarnessRuntime();
const wait = (ms = 5): Promise<void> => new Promise((done) => setTimeout(done, ms));
const chat = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });
const mounted: (() => void)[] = [];
const lastArgs = (name: string): unknown[] | undefined =>
  calls.filter((call) => call.name === name).at(-1)?.args;

function mountPanel(side: 'left' | 'right') {
  let controller!: ReturnType<typeof createConversationController>;
  const stopRoot = runtime.effectRoot(() => { controller = createConversationController(true, side); });
  const stopStart = controller.start();
  runtime.flushSync();
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    stopStart();
    stopRoot();
    runtime.flushSync();
  };
  mounted.push(stop);
  return { stop, controller };
}

function cleanup(): void {
  for (const stop of mounted.splice(0)) stop();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  clearMediaUi();
  mediaUi.dropped = [];
  calls.length = 0;
  listeners.clear();
}

const totalListeners = (): number => {
  let total = 0;
  for (const set of listeners.values()) total += set.size;
  return total;
};

beforeEach(cleanup);
afterEach(cleanup);

describe('3e-2 · punto 6: escuchas globales y archivos soltados (L2, L7)', () => {
  test('medios y archivos soltados se registran una vez para los dos paneles', async () => {
    mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait();
    mountPanel('right');
    bus.openBeside(chat('b'));
    await wait();
    expect(count('presence:start')).toBe(1);
    for (const name of ['wa://media-progress', 'wa://media-retry', 'wa://drag-state', 'wa://files-dropped']) {
      expect(listeners.get(name)?.size ?? 0).toBe(1);
    }
  });

  test('soltar en A no lo borra el panel B y sobrevive al cambio de activo', async () => {
    mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait();
    mountPanel('right');
    bus.openBeside(chat('b'));
    await wait();
    bus.activatePanel('left');
    runtime.flushSync();
    const drop = listeners.get('wa://files-dropped')!;
    const handler = [...drop][0]!;
    calls.length = 0;
    handler({ payload: { files: [{ batchId: 'loteA', index: 0, name: 'x', kind: 'image', size: 1, preview: null }], chatJid: 'a' } });
    expect(mediaUi.dropped).toHaveLength(1);
    expect(mediaUi.dropped[0]?.batchId).toBe('loteA');
    expect(count('wa:clearDropped')).toBe(0);
    bus.activatePanel('right');
    runtime.flushSync();
    expect(mediaUi.dropped).toHaveLength(1);
    expect(count('wa:clearDropped', (_active, _batch, jid) => jid !== 'a' && jid !== null)).toBe(0);
    // Un lote para A mientras está activo B tampoco lo descarta el panel B.
    handler({ payload: { files: [{ batchId: 'loteA2', index: 0, name: 'y', kind: 'image', size: 1, preview: null }], chatJid: 'a' } });
    expect(mediaUi.dropped[0]?.batchId).toBe('loteA2');
    expect(count('wa:clearDropped')).toBe(0);
  });

  test('el lote pertenece a su chat: otro panel no lo envía, no lo quita y no lo descarta', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait();
    const right = mountPanel('right');
    bus.openBeside(chat('b'));
    await wait();
    const handler = [...listeners.get('wa://files-dropped')!][0]!;
    const fileA = { batchId: 'loteA', index: 0, name: 'x', kind: 'image', size: 1, preview: null };
    handler({ payload: { files: [fileA], chatJid: 'a' } });
    expect(droppedFor('a')).toHaveLength(1);
    expect(droppedFor('b')).toHaveLength(0);
    calls.length = 0;
    expect(await right.controller.sendDropped('image')).toBe(false);
    expect(count('wa:enqueueDropped')).toBe(0);
    right.controller.removeAttachment(fileA as never);
    expect(count('wa:removeAttachment')).toBe(0);
    clearDropped('b');
    expect(droppedFor('a')).toHaveLength(1);
    expect(await left.controller.sendDropped('image')).toBe(true);
    await wait();
    expect((lastArgs('wa:enqueueDropped')?.[1] as { chatJid: string }[])[0]?.chatJid).toBe('a');
    expect(lastArgs('wa:sendDropped')?.[1]).toBe('a');
    expect(mediaUi.dropped).toHaveLength(0);
    expect(lastArgs('wa:clearDropped')).toEqual([true, undefined, 'b']);
  });

  test('al quitar el último o descartar el lote se reavisa el chat activo en Rust', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait();
    mountPanel('right');
    bus.openBeside(chat('b'));
    await wait();
    const handler = [...listeners.get('wa://files-dropped')!][0]!;
    const fileA = { batchId: 'loteA', index: 0, name: 'x', kind: 'image', size: 1, preview: null };
    handler({ payload: { files: [fileA], chatJid: 'a' } });
    calls.length = 0;
    bus.activatePanel('left');
    runtime.flushSync();
    expect(count('wa:clearDropped', (_a, batch) => batch === undefined)).toBe(0);
    bus.activatePanel('right');
    runtime.flushSync();
    expect(count('wa:clearDropped', (_a, batch) => batch === undefined)).toBe(0);
    left.controller.removeAttachment(fileA as never);
    expect(count('wa:removeAttachment')).toBe(1);
    expect(lastArgs('wa:clearDropped')).toEqual([true, undefined, 'b']);
    clearDropped('a');
    expect(mediaUi.dropped).toHaveLength(0);
    handler({ payload: { files: [{ ...fileA, batchId: 'loteB' }], chatJid: 'a' } });
    calls.length = 0;
    clearDropped('b');
    expect(droppedFor('a')).toHaveLength(1);
    expect(count('wa:clearDropped')).toBe(0);
    clearDropped('a');
    expect(mediaUi.dropped).toHaveLength(0);
    expect(lastArgs('wa:clearDropped')).toEqual([true, undefined, 'b']);
  });

  test('un lote con archivos y sin dueño no se muestra ni se envía desde ningún panel', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait();
    const right = mountPanel('right');
    bus.openBeside(chat('b'));
    await wait();
    const file = { batchId: 'huerfano', index: 0, name: 'x', kind: 'image' as const, size: 1, preview: null };
    setDroppedFor(null, [file]);
    expect(droppedFor('a')).toEqual([]);
    expect(droppedFor('b')).toEqual([]);
    calls.length = 0;
    expect(await left.controller.sendDropped('image')).toBe(false);
    expect(await right.controller.sendDropped('image')).toBe(false);
    expect(count('wa:enqueueDropped')).toBe(0);
    left.controller.removeAttachment(file as never);
    right.controller.removeAttachment(file as never);
    expect(count('wa:removeAttachment')).toBe(0);
    clearDropped('a');
    expect(mediaUi.dropped).toHaveLength(1);
    clearDropped();
    expect(mediaUi.dropped).toHaveLength(0);
  });

  test('cerrar el panel izquierdo traslada cita y adjuntos preparados del chat derecho', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait();
    const right = mountPanel('right');
    bus.openBeside(chat('b'));
    await wait();
    right.controller.setReply(page('q-b', 'b', { from_me: false }));
    const handler = [...listeners.get('wa://files-dropped')!][0]!;
    handler({ payload: { files: [{ batchId: 'loteB', index: 0, name: 'y', kind: 'image', size: 1, preview: null }], chatJid: 'b' } });
    expect(droppedFor('b')).toHaveLength(1);
    calls.length = 0;
    bus.closePanel('left');
    runtime.flushSync();
    await wait();
    expect(left.controller.chat?.jid).toBe('b');
    expect(right.controller.chat).toBeNull();
    expect(left.controller.replyTo?.id).toBe('q-b');
    expect(droppedFor('b')).toHaveLength(1);
    expect(await left.controller.sendDropped('image')).toBe(true);
    await wait();
    expect((lastArgs('wa:enqueueDropped')?.[1] as { chatJid: string }[])[0]?.chatJid).toBe('b');
  });

  test('cerrar y abrir 50 veces no deja escuchas ni duplica presencia', async () => {
    for (let i = 0; i < 50; i += 1) {
      const { stop } = mountPanel('left');
      await wait(0);
      stop();
      await wait(0);
      expect(totalListeners()).toBe(0);
    }
    expect(count('presence:start')).toBe(50);
    expect(count('presence:stop')).toBe(50);
    expect(count('events:start')).toBe(50);
    expect(count('events:stop')).toBe(50);
    expect(totalListeners()).toBe(0);
  });
});
