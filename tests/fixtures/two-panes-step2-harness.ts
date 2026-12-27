/**
 * Arnés para pruebas nuevas del paso 2: controlador real compilado con
 * svelte/compiler y dobles que permiten retener respuestas de IPC para cambiar
 * el panel activo a mitad de cada espera.
 */
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { AttachmentPickResult, Message, MessagesListResult, ReactionParams, SendTextParams } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes-step2', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(`
export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';
`, { filename: 'step2-runtime.svelte.js', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(CLIENT_URL))
  .replaceAll('"svelte/internal/client"', JSON.stringify(CLIENT_URL));
const runtime = await import(`data:text/javascript;base64,${Buffer.from(runtimeJs).toString('base64')}`) as {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
};
export const flushSync = runtime.flushSync;
export const effectRoot = runtime.effectRoot;

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible' as 'visible' | 'hidden',
  hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });
export { windowTarget, documentTarget };

export function page(id: string, jid = 'a', extra: Partial<Message> = {}): Message {
  return {
    id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1,
    kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
    status: null, edited: false, starred: false, ...extra,
  };
}

export interface Call { name: string; args: unknown[] }
export const calls: Call[] = [];
export function log(name: string, ...args: unknown[]): void { calls.push({ name, args }); }
export function resetLog(): void { calls.length = 0; }
export function count(name: string, predicate?: (...args: unknown[]) => boolean): number {
  return calls.filter((call) => call.name === name && (!predicate || predicate(...call.args))).length;
}
export const lastArgs = (name: string): unknown[] | undefined =>
  calls.filter((call) => call.name === name).at(-1)?.args;

export interface Deferred<T> { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void }
export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

export const hooks: {
  handlers: import('../../src/scripts/conversation-events').ConversationEventHandlers | null;
  accountListener: ((change: { type: string; generation?: number }) => void) | null;
  listImpl: ((jid: string, before: string | null) => Promise<MessagesListResult>) | null;
  sendTextImpl: ((params: SendTextParams) => Promise<{ message: Message }>) | null;
  reactImpl: ((params: ReactionParams) => Promise<Record<string, never>>) | null;
  pickImpl: ((kind: string, batchId: string | null) => Promise<AttachmentPickResult>) | null;
  enqueueImpl: ((batchId: string, items: unknown[]) => Promise<void>) | null;
  sendDroppedImpl: ((...args: unknown[]) => Promise<{ message: Message }>) | null;
  editImpl: ((params: unknown) => Promise<void>) | null;
} = {
  handlers: null, accountListener: null, listImpl: null, sendTextImpl: null, reactImpl: null,
  pickImpl: null, enqueueImpl: null, sendDroppedImpl: null, editImpl: null,
};

const draftMemory = new Map<string, string>();
const resolvePath = (path: string) => import.meta.resolve(path);
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };
const accountListeners = new Set<(change: { type: string; generation?: number }) => void>();
const saverListeners = new Set<(saving: boolean) => void>();
let saving = false;
export function setSaving(value: boolean): void {
  saving = value;
  for (const listener of [...saverListeners]) listener(value);
}
export const saverListenerCount = (): number => saverListeners.size;
export function fireAccountReset(change: { type: string; generation?: number } = { type: 'reset', generation: 2 }): void {
  for (const listener of [...accountListeners]) listener(change);
}

const append = (id: string, text: string, extra: Partial<Message> = {}): Message =>
  page(id, 'a', { from_me: true, text, status: 'sent', ...extra });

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
    return { ...empty };
  },
  waMessagesOlder: async (chatJid: string) => {
    log('wa:messagesOlder', chatJid);
    return { status: 'empty', messages: [], next_before: null };
  },
  waSendText: async (params: SendTextParams) => {
    log('wa:sendText', params);
    if (hooks.sendTextImpl) return hooks.sendTextImpl(params);
    return { message: page(params.client_id.replaceAll('-', '').toUpperCase(), params.chat_jid, { from_me: true, text: params.text, status: 'sent' }) };
  },
  waEnqueueDropped: async (batchId: string, items: unknown[]) => {
    log('wa:enqueueDropped', batchId, items);
    if (hooks.enqueueImpl) await hooks.enqueueImpl(batchId, items);
  },
  waPickAttachments: async (kind: string, batchId: string | null) => {
    log('wa:pickAttachments', kind, batchId);
    if (hooks.pickImpl) return hooks.pickImpl(kind, batchId);
    return { files: [], rejected: [], selected: 0 };
  },
  waRemoveAttachment: async (batchId: string, index: number) => { log('wa:removeAttachment', batchId, index); },
  waRetryAttachment: async () => ({ message: page('retry') }),
  waSendDropped: async (...args: unknown[]) => {
    log('wa:sendDropped', ...args);
    if (hooks.sendDroppedImpl) return hooks.sendDroppedImpl(...args);
    return {
      message: page('dropped', String(args[1] ?? 'a'), {
        from_me: true, kind: String(args[2] ?? 'text') as Message['kind'], status: 'sent',
      }),
    };
  },
  waStar: async (jid: string, id: string, starred: boolean) => { log('wa:star', jid, id, starred); },
  waDiscardAttachment: async (clientId: string, jid: string) => { log('wa:discardAttachment', clientId, jid); },
  waReact: async (params: ReactionParams) => {
    log('wa:react', params);
    if (hooks.reactImpl) return hooks.reactImpl(params);
    return {};
  },
}));
mock.module(resolvePath('../../src/lib/tauri/notifications.ts'), () => ({
  waSetActiveChat: async (jid: string | null) => { log('notif:setActiveChat', jid); },
}));
mock.module(resolvePath('../../src/lib/tauri/message-actions.ts'), () => ({
  waChatPermissions: async () => ({ admin: false, can_pin: true }),
  waDeleteMessage: async (params: unknown) => { log('wa:deleteMessage', params); },
  waEditMessage: async (params: unknown) => {
    log('wa:editMessage', params);
    if (hooks.editImpl) await hooks.editImpl(params);
  },
  waPinMessage: async (params: unknown) => { log('wa:pinMessage', params); },
  waMessageInfo: async () => ({}),
}));
mock.module(resolvePath('../../src/scripts/conversation-events.ts'), () => ({
  startConversationEvents: (_native: boolean, handlers: import('../../src/scripts/conversation-events').ConversationEventHandlers) => {
    hooks.handlers = handlers;
    log('events:start');
    return () => log('events:stop');
  },
}));
const mediaUi = {
  dropped: [] as unknown[], droppedChatJid: undefined as string | null | undefined,
  progress: {}, retrying: {}, viewer: null, dragging: false,
};
mock.module(resolvePath('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  mediaUi,
  droppedFor: (jid: string | null) => jid && mediaUi.droppedChatJid === jid ? mediaUi.dropped : [],
  setDroppedFor: (jid: string | null, files: unknown[]) => {
    mediaUi.dropped = files;
    mediaUi.droppedChatJid = files.length > 0 ? jid : undefined;
  },
  clearDropped: () => { mediaUi.dropped = []; mediaUi.droppedChatJid = undefined; log('media:clearDropped'); },
  clearMediaUi: () => log('media:clearMediaUi'),
  startMediaEvents: (
    _native: boolean,
    canDrop: () => boolean,
    currentChat: () => string | null,
    onRejected: (rejected: unknown[], selected: number) => void,
  ) => {
    log('media:start');
    void canDrop; void currentChat; void onRejected;
    return () => log('media:stop');
  },
}));
mock.module(resolvePath('../../src/scripts/presence.ts'), () => ({
  startPresence: () => { log('presence:start'); return () => log('presence:stop'); },
}));
mock.module(resolvePath('../../src/scripts/background-saver.ts'), () => ({
  onSaverChange: (listener: (value: boolean) => void) => {
    saverListeners.add(listener);
    return () => { saverListeners.delete(listener); };
  },
  isSaving: () => saving,
  startBackgroundSaver: () => () => {},
  startVisibleClock: () => () => {},
}));
mock.module(resolvePath('../../src/scripts/conversation-drafts.ts'), () => ({
  createConversationDrafts: () => {
    log('drafts:create');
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
    accountListeners.add(listener);
    hooks.accountListener = listener;
    log('account:subscribe');
    return () => {
      accountListeners.delete(listener);
      hooks.accountListener = [...accountListeners].at(-1) ?? null;
      log('account:unsubscribe');
    };
  },
}));

const bus = await import('../../src/scripts/conversation-bus.ts');
export { bus };
const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
export { createConversationController, mediaUi, append };
export type Controller = ReturnType<typeof createConversationController>;
export type PanelSide = 'left' | 'right';

export const chat = (jid: string): { jid: string; name: string; kind: 'direct' } =>
  ({ jid, name: jid, kind: 'direct' });

export interface Panel { controller: Controller; events: import('../../src/scripts/conversation-events').ConversationEventHandlers; stop(): void }
const mounted: Panel[] = [];

export function mountPanel(side: PanelSide = 'left'): Panel {
  let controller!: Controller;
  const stopRoot = effectRoot(() => { controller = createConversationController(true, side); });
  const stopStart = controller.start();
  flushSync();
  let stopped = false;
  const panel: Panel = {
    controller,
    events: hooks.handlers!,
    stop() {
      if (stopped) return;
      stopped = true;
      stopStart();
      stopRoot();
      flushSync();
    },
  };
  mounted.push(panel);
  return panel;
}

export async function mountSplit(): Promise<{ left: Panel; right: Panel }> {
  const left = mountPanel('left');
  bus.selectConversation(chat('a'));
  await wait(5);
  const right = mountPanel('right');
  bus.openBeside(chat('b'));
  await wait(5);
  return { left, right };
}

export function cleanup(): void {
  for (const panel of mounted.splice(0)) panel.stop();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  bus.selectConversation(null);
  resetEnvironment();
}

export function resetEnvironment(): void {
  documentTarget.documentElement.dataset.waState = 'connected';
  documentTarget.documentElement.dataset.locked = 'false';
  documentTarget.visibilityState = 'visible';
  resetLog();
  hooks.handlers = null;
  hooks.accountListener = null;
  accountListeners.clear();
  saverListeners.clear();
  saving = false;
  hooks.listImpl = null;
  hooks.sendTextImpl = null;
  hooks.reactImpl = null;
  hooks.pickImpl = null;
  hooks.enqueueImpl = null;
  hooks.sendDroppedImpl = null;
  hooks.editImpl = null;
  draftMemory.clear();
  mediaUi.dropped = [];
  mediaUi.droppedChatJid = undefined;
}

export const wait = (ms = 5): Promise<void> => new Promise((done) => setTimeout(done, ms));
