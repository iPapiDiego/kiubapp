import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Message, MessagesListResult, MessagesOlderResult, SendTextParams } from '../../src/types/wa';
import type { ConversationEventHandlers } from '../../src/scripts/conversation-events';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });
const resolve = (path: string) => import.meta.resolve(path);
const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible',
  hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const page = (id: string, jid: string): Message => ({
  id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1,
  kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
  status: null, edited: false, starred: false,
});
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
let olderDeferred: Deferred<MessagesOlderResult> | null = null;
let olderCalls: string[] = [];
let dropOlder = false;
mock.module(resolve('../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async () => {},
  waMarkRead: async () => {},
  waSetTyping: async () => {},
  waSubscribePresence: async () => {},
  waMessagesList: async ({ chat_jid }: { chat_jid: string }) => {
    if (chat_jid === 'a') return { ...empty, messages: [page('recent-a', chat_jid)] };
    return { ...empty, messages: [page(`recent-${chat_jid}`, chat_jid)] };
  },
  waMessagesAround: async () => ({ ...empty }),
  waSendText: (_params: SendTextParams) => Promise.reject(new Error('unused')),
  waMessagesOlder: (chatJid: string) => {
    olderCalls.push(chatJid);
    if (dropOlder) return Promise.reject(new Error('offline'));
    if (!olderDeferred) throw new Error('missing deferred older response');
    return olderDeferred.promise;
  },
}));
mock.module(resolve('../../src/lib/tauri/notifications.ts'), () => ({ waSetActiveChat: async () => {} }));
mock.module(resolve('../../src/scripts/conversation-events.ts'), () => ({
  startConversationEvents: (_native: boolean, _handlers: ConversationEventHandlers) => () => {},
}));
mock.module(resolve('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  clearDropped: () => {}, clearMediaUi: () => {}, mediaUi: { dropped: [] }, startMediaEvents: () => () => {},
}));
mock.module(resolve('../../src/scripts/presence.ts'), () => ({ startPresence: () => () => {} }));

const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
const wait = () => new Promise((resolveWait) => setTimeout(resolveWait, 0));
const a = { jid: 'a', name: 'A', kind: 'direct' as const };
const b = { jid: 'b', name: 'B', kind: 'direct' as const };
const controller = createConversationController(true);
const stop = controller.start();
controller.openSelection(a);
await wait();
assert.equal(controller.olderPhase, 'idle');
assert.equal(controller.messages[0]?.id, 'recent-a');

olderDeferred = deferred<MessagesOlderResult>();
const pending = controller.loadOlder();
await wait();
assert.equal(controller.olderPhase, 'requesting');
assert.deepEqual(olderCalls, ['a']);

controller.openSelection(b);
await wait();
assert.equal(controller.chat?.jid, 'b');
assert.equal(controller.olderPhase, 'idle');
assert.equal(controller.messages.some((message) => message.id === 'old-a'), false);

olderDeferred.resolve({ status: 'ok', messages: [page('old-a', 'a')], next_before: null });
await pending;
await wait();
assert.equal(controller.chat?.jid, 'b');
assert.equal(controller.olderPhase, 'idle');
assert.equal(controller.messages.some((message) => message.id === 'old-a'), false);

controller.openSelection(a);
await wait();
assert.equal(controller.chat?.jid, 'a');
assert.equal(controller.olderPhase, 'idle');
assert.equal(controller.messages.some((message) => message.id === 'old-a'), false);

windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'disconnected' } }));
await wait();
await controller.loadOlder();
assert.equal(controller.olderPhase, 'offline');
windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
await wait();
assert.equal(controller.olderPhase, 'idle');

olderDeferred = null;
dropOlder = true;
await controller.loadOlder();
assert.equal(controller.olderPhase, 'offline');
windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
await wait();
assert.equal(controller.olderPhase, 'idle');

stop();
console.log('synthetic controller history passed');
