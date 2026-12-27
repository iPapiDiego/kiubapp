/**
 * Arnés común para las pruebas nuevas del controlador de conversación:
 * compila el `.svelte.ts` real con `svelte/compiler`, registra dobles de los
 * módulos limítrofes (IPC, borradores, eventos) y monta el controlador dentro
 * de `$effect.root` con `flushSync` (`effect_root`/`flush`).
 */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { Message, MessagesListResult, SendTextParams } from '../../src/types/wa';
import type { ConversationEventHandlers } from '../../src/scripts/conversation-events';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(`
export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';
`, { filename: 'controller-runtime.svelte.js', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(CLIENT_URL))
  .replaceAll('"svelte/internal/client"', JSON.stringify(CLIENT_URL));
const runtime = await import(`data:text/javascript;base64,${Buffer.from(runtimeJs).toString('base64')}`) as {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
};
export const flushSync = runtime.flushSync;

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible' as 'visible' | 'hidden',
  hasFocus: () => focused,
  querySelector: () => null,
});
let focused = true;
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, {
  window: windowTarget, document: documentTarget, HTMLElement: class {},
});
export { windowTarget, documentTarget };

export function setFocused(value: boolean): void { focused = value; }
export function setVisibility(value: 'visible' | 'hidden'): void { documentTarget.visibilityState = value; }
export function setAppState(state: string, locked = false): void {
  documentTarget.documentElement.dataset.waState = state;
  documentTarget.documentElement.dataset.locked = locked ? 'true' : 'false';
}
export function resetAppState(): void {
  setAppState('connected', false);
  setVisibility('visible');
  focused = true;
}

export function page(id: string, jid = 'a', extra: Partial<Message> = {}): Message {
  return {
    id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1,
    kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
    status: null, edited: false, starred: false, ...extra,
  };
}
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };

export interface Call { name: string; args: unknown[] }
export const calls: Call[] = [];
export function log(name: string, ...args: unknown[]): void { calls.push({ name, args }); }
export function resetLog(): void { calls.length = 0; }
export function count(name: string, predicate?: (...args: unknown[]) => boolean): number {
  return calls.filter((call) => call.name === name && (!predicate || predicate(...call.args))).length;
}
export function has(name: string, predicate?: (...args: unknown[]) => boolean): boolean {
  return count(name, predicate) > 0;
}
export function indexOf(name: string, predicate?: (...args: unknown[]) => boolean): number {
  return calls.findIndex((call) => call.name === name && (!predicate || predicate(...call.args)));
}

export const hooks: {
  handlers: ConversationEventHandlers | null;
  accountListener: ((change: { type: string; generation?: number }) => void) | null;
  media: {
    canDrop: () => boolean;
    currentChat: () => string | null;
    onRejected: (rejected: unknown[], selected: number) => void;
  } | null;
  listImpl: ((jid: string, before: string | null) => Promise<MessagesListResult>) | null;
  aroundImpl: ((jid: string, id: string) => Promise<MessagesListResult>) | null;
  olderImpl: ((jid: string) => Promise<unknown>) | null;
} = { handlers: null, accountListener: null, media: null, listImpl: null, aroundImpl: null, olderImpl: null };

const draftMemory = new Map<string, string>();
const resolvePath = (path: string) => import.meta.resolve(path);

mock.module(resolvePath('../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async (active?: boolean, batchId?: string, chatJid?: string | null) => {
    log('wa:clearDropped', active, batchId, chatJid);
  },
  waMarkRead: async (jid: string) => { log('wa:markRead', jid); },
  waSetTyping: async (jid: string, typing: boolean) => { log('wa:setTyping', jid, typing); },
  waSubscribePresence: async (jid: string) => { log('wa:subscribePresence', jid); },
  waSetPresence: async (available: boolean) => { log('wa:setPresence', available); },
  waMessagesList: async ({ chat_jid, before }: { chat_jid: string; before?: string | null }) => {
    log('wa:messagesList', chat_jid, before ?? null);
    if (hooks.listImpl) return hooks.listImpl(chat_jid, before ?? null);
    return { ...empty, messages: [page(`m-${chat_jid}`, chat_jid)] };
  },
  waMessagesAround: async ({ chat_jid, message_id }: { chat_jid: string; message_id: string }) => {
    log('wa:messagesAround', chat_jid, message_id);
    if (hooks.aroundImpl) return hooks.aroundImpl(chat_jid, message_id);
    return { ...empty };
  },
  waMessagesOlder: async (chatJid: string) => {
    log('wa:messagesOlder', chatJid);
    if (hooks.olderImpl) return hooks.olderImpl(chatJid);
    return { status: 'empty', messages: [], next_before: null };
  },
  waSendText: async (params: SendTextParams) => {
    log('wa:sendText', params);
    return { message: page(params.client_id.replaceAll('-', '').toUpperCase(), params.chat_jid, { from_me: true, text: params.text, status: 'sent' }) };
  },
  waEnqueueDropped: async (batchId: string, items: unknown[]) => { log('wa:enqueueDropped', batchId, items); },
  waPickAttachments: async () => ({ files: [], rejected: [], selected: 0 }),
  waRemoveAttachment: async (batchId: string, index: number) => { log('wa:removeAttachment', batchId, index); },
  waRetryAttachment: async () => ({ message: page('retry') }),
  waSendDropped: async (...args: unknown[]) => { log('wa:sendDropped', ...args); return { message: page('dropped') }; },
  waStar: async (jid: string, id: string, starred: boolean) => { log('wa:star', jid, id, starred); },
  waDiscardAttachment: async (clientId: string, jid: string) => { log('wa:discardAttachment', clientId, jid); },
  waReact: async (params: unknown) => { log('wa:react', params); },
}));
mock.module(resolvePath('../../src/lib/tauri/notifications.ts'), () => ({
  waSetActiveChat: async (jid: string | null) => { log('notif:setActiveChat', jid); },
}));
mock.module(resolvePath('../../src/scripts/conversation-events.ts'), () => ({
  startConversationEvents: (_native: boolean, handlers: ConversationEventHandlers) => {
    hooks.handlers = handlers;
    log('events:start');
    return () => log('events:stop');
  },
}));
const mediaUi = { dropped: [] as unknown[], progress: {}, retrying: {}, viewer: null, dragging: false };
mock.module(resolvePath('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  mediaUi,
  clearDropped: () => log('media:clearDropped'),
  clearMediaUi: () => log('media:clearMediaUi'),
  startMediaEvents: (
    _native: boolean,
    canDrop: () => boolean,
    currentChat: () => string | null,
    onRejected: (rejected: unknown[], selected: number) => void,
  ) => {
    hooks.media = { canDrop, currentChat, onRejected };
    log('media:start');
    return () => log('media:stop');
  },
}));
mock.module(resolvePath('../../src/scripts/presence.ts'), () => ({
  startPresence: () => { log('presence:start'); return () => log('presence:stop'); },
}));
mock.module(resolvePath('../../src/scripts/conversation-drafts.ts'), () => ({
  createConversationDrafts: () => {
    draftMemory.clear();
    return {
      get: (jid: string) => draftMemory.get(jid) ?? '',
      set: (jid: string, text: string) => { draftMemory.set(jid, text); },
      clear: (jid: string) => { draftMemory.delete(jid); log('draft:clear', jid); },
      clearAll: () => { draftMemory.clear(); log('draft:clearAll'); },
      open: (jid: string) => log('draft:open', jid),
      connected: (jid: string | undefined) => log('draft:connected', jid),
      flush: (jid: string) => log('draft:flush', jid),
      flushAll: () => log('draft:flushAll'),
      start: () => log('draft:start'),
      dispose: () => log('draft:dispose'),
    };
  },
}));
mock.module(resolvePath('../../src/scripts/failed-attachment-ui.ts'), () => ({
  createFailedAttachmentUi: () => ({
    open: (jid: string) => log('failed:open', jid),
    invalidate: () => log('failed:invalidate'),
    upsert: (message: Message) => log('failed:upsert', message.id),
    status: (event: unknown) => log('failed:status', event),
    start: () => log('failed:start'),
    stop: () => log('failed:stop'),
  }),
}));
mock.module(resolvePath('../../src/scripts/account-reset.ts'), () => ({
  onAccountChange: (listener: (change: { type: string; generation?: number }) => void) => {
    hooks.accountListener = listener;
    log('account:subscribe');
    return () => { hooks.accountListener = null; log('account:unsubscribe'); };
  },
}));

const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
export { createConversationController };
export type Controller = ReturnType<typeof createConversationController>;

export function resetEnvironment(): void {
  resetAppState();
  resetLog();
  hooks.handlers = null;
  hooks.accountListener = null;
  hooks.media = null;
  hooks.listImpl = null;
  hooks.aroundImpl = null;
  hooks.olderImpl = null;
  draftMemory.clear();
}

export interface MountedController {
  controller: Controller;
  stop(): void;
  dispose(): void;
}

/** Crea y arranca el controlador dentro de un `$effect.root`, asentando con `flushSync`. */
export function mountController(native: boolean): MountedController {
  let controller!: Controller;
  const stopRoot = runtime.effectRoot(() => {
    controller = createConversationController(native);
  });
  flushSync();
  const stopStart = controller.start();
  flushSync();
  let stopped = false;
  const stop = (): void => {
    assert.equal(stopped, false);
    stopped = true;
    stopStart();
    flushSync();
  };
  return {
    controller,
    stop,
    dispose: () => {
      if (!stopped) stop();
      stopRoot();
      flushSync();
    },
  };
}

export const wait = (ms = 0): Promise<void> => new Promise((done) => setTimeout(done, ms));
