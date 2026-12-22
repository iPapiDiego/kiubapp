import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Message, MessagesListResult, SendTextParams } from '../../src/types/wa';
import type { ConversationEventHandlers } from '../../src/scripts/conversation-events';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });
const resolve = (path: string) => import.meta.resolve(path);
const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), { documentElement: { dataset: { waState: 'disconnected', locked: 'false' } }, visibilityState: 'visible', hasFocus: () => true, querySelector: () => null });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });
let handlers!: ConversationEventHandlers;
let calls: SendTextParams[] = [];
let listDeferred: ((result: MessagesListResult) => void) | null = null;
let deferNextList = false;
let aroundFails = false;
let resolveSend!: (result: { message: Message }) => void;
let reads = 0;
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };
const page = (id: string, jid = 'a'): Message => ({ id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1, kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [], status: null, edited: false, starred: false });
mock.module(resolve('../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async () => {}, waMarkRead: async () => { reads++; }, waSetTyping: async () => {}, waSubscribePresence: async () => {},
  waMessagesList: async ({ chat_jid }: { chat_jid: string }) => {
    if (deferNextList) { deferNextList = false; return new Promise<MessagesListResult>((r) => { listDeferred = r; }); }
    return { ...empty, messages: [page(`recent-${chat_jid}`, chat_jid)] };
  },
  waMessagesAround: async ({ chat_jid }: { chat_jid: string }) => {
    if (aroundFails) throw new Error('missing');
    return { ...empty, messages: [page('old', chat_jid)], next_before: 'older' };
  },
  waSendText: (params: SendTextParams) => { calls.push(params); return new Promise((r) => { resolveSend = r; }); },
}));
mock.module(resolve('../../src/lib/tauri/notifications.ts'), () => ({ waSetActiveChat: async () => {} }));
mock.module(resolve('../../src/scripts/conversation-events.ts'), () => ({ startConversationEvents: (_native: boolean, h: ConversationEventHandlers) => { handlers = h; return () => {}; } }));
mock.module(resolve('../../src/scripts/conversation-media-state.svelte.ts'), () => ({ clearDropped: () => {}, clearMediaUi: () => {}, mediaUi: { dropped: [] }, startMediaEvents: () => () => {} }));
mock.module(resolve('../../src/scripts/presence.ts'), () => ({ startPresence: () => () => {} }));
const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
const wait = () => new Promise((r) => setTimeout(r, 0));
const a = { jid: 'a', name: 'A', kind: 'direct' as const };
const b = { jid: 'b', name: 'B', kind: 'direct' as const };
const controller = createConversationController(true); const stop = controller.start();
controller.openSelection(a); await wait(); await controller.send('Prueba');
const failed = controller.messages.find((m) => m.text === 'Prueba');
assert.equal(failed?.status, 'failed'); assert.ok(failed);
controller.openSelection(b); await wait(); controller.openSelection(a); await wait();
assert.equal(controller.messages.filter((m) => m.id === failed.id).length, 1);
windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
controller.retryMessage(failed); controller.retryMessage(failed);
assert.equal(calls.length, 1); assert.equal(calls[0]?.client_id.replaceAll('-', '').toUpperCase(), failed.id);
assert.equal(controller.isRetrying(failed), true);
resolveSend({ message: { ...failed, status: 'sent' } }); await wait();
assert.equal(controller.messages.find((m) => m.id === failed.id)?.status, 'sent');
assert.equal(await controller.around('old'), true); const readCount = reads;
handlers.upsertIncoming(page('incoming')); await wait();
assert.deepEqual(controller.messages.map((m) => m.id), ['old']); assert.equal(reads, readCount);
await controller.recent(); assert.equal(controller.historical, false); assert.equal(controller.messages[0]?.id, 'recent-a');
windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'disconnected' } }));
await controller.send('Eliminar'); const deleted = controller.messages.find((m) => m.text === 'Eliminar'); assert.ok(deleted);
controller.openSelection(b); await wait(); handlers.removeMessage('a', deleted.id); controller.openSelection(a); await wait();
assert.equal(controller.messages.some((m) => m.id === deleted.id), false);
controller.openSelection(b); await wait(); deferNextList = true; controller.openSelection({ jid: 'c', name: 'C', kind: 'direct' });
assert.equal(controller.loadingFirst, true); aroundFails = true; assert.equal(await controller.around('missing'), false);
assert.equal(controller.loadingFirst, true); assert.ok(listDeferred);
(listDeferred as (result: MessagesListResult) => void)({ ...empty, messages: [page('recent-c', 'c')] }); await wait();
assert.equal(controller.messages[0]?.id, 'recent-c'); assert.equal(controller.loadingFirst, false);
stop(); console.log('synthetic controller integration passed');
