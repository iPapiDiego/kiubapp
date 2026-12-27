/** Arnés mínimo para el modo de dos paneles y su sincronización con Rust. */
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { Message, MessagesListResult, SendTextParams } from '../../src/types/wa';
import type { ConversationEventHandlers } from '../../src/scripts/conversation-events';

Bun.plugin({ name: 'svelte-runes-split-mode', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(`
export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';
`, { filename: 'split-mode-runtime.svelte.js', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(CLIENT_URL))
  .replaceAll('"svelte/internal/client"', JSON.stringify(CLIENT_URL));
const runtime = await import(`data:text/javascript;base64,${Buffer.from(runtimeJs).toString('base64')}`) as {
  flushSync(): void; effectRoot(fn: () => void): () => void;
};
export const flushSync = runtime.flushSync;

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });
export { windowTarget, documentTarget };

export const calls: { name: string; args: unknown[] }[] = [];
export const log = (name: string, ...args: unknown[]): void => { calls.push({ name, args }); };
export const count = (name: string, predicate?: (...args: unknown[]) => boolean): number =>
  calls.filter((call) => call.name === name && (!predicate || predicate(...call.args))).length;
export const resetLog = (): void => { calls.length = 0; };
const page = (id: string, jid = 'a', extra: Partial<Message> = {}): Message => ({
  id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1,
  kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
  status: null, edited: false, starred: false, ...extra,
});
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };

export interface SplitCall {
  two: boolean;
  resolve: () => void;
  reject: (error?: unknown) => void;
  settled: boolean;
}
export const splitState = {
  manual: false,
  fail: 0,
  calls: [] as SplitCall[],
};
export const hooks: {
  handlers: ConversationEventHandlers | null;
  accountListener: ((change: { type: string; generation?: number }) => void) | null;
  drag: { blocked?: () => boolean; singlePanel: () => boolean } | null;
  listImpl: ((jid: string, before: string | null) => Promise<MessagesListResult>) | null;
} = { handlers: null, accountListener: null, drag: null, listImpl: null };

mock.module(import.meta.resolve('../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async (active?: boolean, batchId?: string, chatJid?: string | null) => {
    log('wa:clearDropped', active, batchId, chatJid);
  },
  waSetDropTarget: async (chatJid: string | null) => { log('wa:setDropTarget', chatJid); },
  waSetSplitPanels: (twoPanels: boolean) => {
    log('wa:setSplitPanels', twoPanels);
    if (splitState.fail > 0) {
      splitState.fail -= 1;
      const failed = { two: twoPanels, settled: true, resolve() {}, reject() {} };
      splitState.calls.push(failed);
      return Promise.reject(new Error('fallo'));
    }
    if (splitState.manual) {
      return new Promise<void>((resolveDone, rejectDone) => {
        splitState.calls.push({
          two: twoPanels,
          settled: false,
          resolve: () => { const call = splitState.calls.at(-1)!; call.settled = true; resolveDone(); },
          reject: (error?: unknown) => { const call = splitState.calls.at(-1)!; call.settled = true; rejectDone(error ?? new Error('fallo')); },
        });
      });
    }
    splitState.calls.push({ two: twoPanels, settled: true, resolve() {}, reject() {} });
    return Promise.resolve();
  },
  waMarkRead: async (jid: string) => { log('wa:markRead', jid); },
  waSetTyping: async (jid: string, typing: boolean) => { log('wa:setTyping', jid, typing); },
  waSubscribePresence: async (jid: string) => { log('wa:subscribePresence', jid); },
  waMessagesList: async ({ chat_jid, before }: { chat_jid: string; before?: string | null }) => {
    log('wa:messagesList', chat_jid, before ?? null);
    if (hooks.listImpl) return hooks.listImpl(chat_jid, before ?? null);
    return { ...empty, messages: [page(`m-${chat_jid}`, chat_jid)] };
  },
  waMessagesAround: async () => ({ ...empty }),
  waMessagesOlder: async () => ({ status: 'empty', messages: [], next_before: null }),
  waSendText: async (params: SendTextParams) => ({
    message: page(params.client_id.replaceAll('-', '').toUpperCase(), params.chat_jid, { from_me: true, text: params.text, status: 'sent' }),
  }),
  waEnqueueDropped: async () => {},
  waPickAttachments: async () => ({ files: [], rejected: [], selected: 0 }),
  waRemoveAttachment: async () => {},
  waRetryAttachment: async () => ({ message: page('retry') }),
  waSendDropped: async () => ({ message: page('dropped') }),
  waStar: async () => {},
  waDiscardAttachment: async () => {},
  waReact: async () => {},
}));
mock.module(import.meta.resolve('../../src/lib/tauri/notifications.ts'), () => ({
  waSetActiveChat: async (jid: string | null) => { log('notif:setActiveChat', jid); },
}));
mock.module(import.meta.resolve('../../src/scripts/conversation-events.ts'), () => ({
  startConversationEvents: (_native: boolean, handlers: ConversationEventHandlers) => {
    hooks.handlers = handlers; log('events:start'); return () => log('events:stop');
  },
}));
const mediaUi = { dropped: [] as unknown[], progress: {}, retrying: {}, viewer: null, dragging: false };
mock.module(import.meta.resolve('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  mediaUi,
  clearDropped: () => log('media:clearDropped'),
  clearMediaUi: () => log('media:clearMediaUi'),
  startMediaEvents: (
    _native: boolean, canDrop: () => boolean, currentChat: () => string | null,
    onRejected: (rejected: unknown[], selected: number) => void, _resolve?: unknown,
    drag?: { blocked?: () => boolean; singlePanel: () => boolean },
  ) => {
    hooks.drag = drag ?? null;
    void canDrop; void currentChat; void onRejected;
    return () => log('media:stop');
  },
}));
mock.module(import.meta.resolve('../../src/scripts/presence.ts'), () => ({
  startPresence: () => { log('presence:start'); return () => log('presence:stop'); },
}));
const draftMemory = new Map<string, string>();
mock.module(import.meta.resolve('../../src/scripts/conversation-drafts.ts'), () => ({
  createConversationDrafts: () => ({
    get: (jid: string) => draftMemory.get(jid) ?? '',
    set: (jid: string, text: string) => { draftMemory.set(jid, text); },
    clear: (jid: string) => { draftMemory.delete(jid); },
    clearAll: () => { draftMemory.clear(); }, open: () => {}, connected: () => {},
    flush: () => {}, flushAll: () => {}, start: () => {}, dispose: () => {},
  }),
}));
mock.module(import.meta.resolve('../../src/scripts/failed-attachment-ui.ts'), () => ({
  createFailedAttachmentUi: () => ({
    open: () => {}, invalidate: () => {}, upsert: () => {}, status: () => {}, start: () => {}, stop: () => {},
  }),
}));
mock.module(import.meta.resolve('../../src/scripts/account-reset.ts'), () => ({
  onAccountChange: (listener: (change: { type: string; generation?: number }) => void) => {
    hooks.accountListener = listener;
    return () => { hooks.accountListener = null; };
  },
}));

const bus = await import('../../src/scripts/conversation-bus.ts');
export { bus };
const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
export type Controller = ReturnType<typeof createConversationController>;
export const chat = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });
const stops: (() => void)[] = [];

export function mountPanel(side: 'left' | 'right'): Controller {
  let controller!: Controller;
  const stopRoot = runtime.effectRoot(() => {
    controller = createConversationController(true, side);
  });
  runtime.flushSync();
  const stopStart = controller.start();
  runtime.flushSync();
  let stopped = false;
  stops.push(() => {
    if (stopped) return;
    stopped = true;
    stopStart();
    stopRoot();
    runtime.flushSync();
  });
  return controller;
}

export async function mountSplit() {
  const left = mountPanel('left');
  bus.selectConversation(chat('a'));
  await wait(5);
  const right = mountPanel('right');
  bus.openBeside(chat('b'));
  await wait(5);
  return { left, right };
}

export function cleanup(): void {
  for (const stop of stops.splice(0).reverse()) stop();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  bus.selectConversation(null);
  documentTarget.documentElement.dataset.locked = 'false';
  documentTarget.documentElement.dataset.waState = 'connected';
  hooks.handlers = null;
  hooks.accountListener = null;
  hooks.drag = null;
  hooks.listImpl = null;
  draftMemory.clear();
  mediaUi.dropped = [];
  splitState.manual = false;
  splitState.fail = 0;
  splitState.calls = [];
  resetLog();
}

export const wait = (ms = 5): Promise<void> => new Promise((done) => setTimeout(done, ms));
