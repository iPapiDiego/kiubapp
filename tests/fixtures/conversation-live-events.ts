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
const documentTarget = Object.assign(new EventTarget(), { documentElement: { dataset: { waState: 'connected', locked: 'false' } }, visibilityState: 'visible', hasFocus: () => true, querySelector: () => null });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });
let handlers!: ConversationEventHandlers;
let calls: SendTextParams[] = [];
let listDeferred: ((result: MessagesListResult) => void) | null = null;
let deferNextList = false;
let aroundFails = false;
let resolveSend!: (result: { message: Message }) => void;
let reads = 0;
const subscribed: string[] = [];
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };
const page = (id: string, jid = 'a'): Message => ({ id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1, kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [], status: null, edited: false, starred: false });
mock.module(resolve('../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async () => {}, waMarkRead: async () => { reads++; }, waSetTyping: async () => {}, waSubscribePresence: async (jid: string) => { subscribed.push(jid); },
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
const controller = createConversationController(true); const stop = controller.start();
const connection = (state: string): boolean => windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state } }));
const ids = (): string[] => controller.messages.map((m) => m.id);

// C2: lo que llega mientras la primera página sigue en vuelo no se pierde.
deferNextList = true; controller.openSelection(a); await wait();
handlers.upsertIncoming({ ...page('nuevo'), timestamp: 2 });
assert.ok(listDeferred);
(listDeferred as (result: MessagesListResult) => void)({ ...empty, messages: [page('viejo')] }); await wait();
assert.deepEqual(ids(), ['viejo', 'nuevo']);

// C2: una edición (live=false) actualiza la burbuja cargada y no añade ajenas.
handlers.applyEdit({ ...page('viejo'), text: 'editado', edited: true });
handlers.applyEdit(page('historial'));
assert.equal(controller.messages[0]?.text, 'editado');
assert.deepEqual(ids(), ['viejo', 'nuevo']);

// C1: null borra lo que ya no se sabe; al perder conexión se limpia y al volver se suscribe.
handlers.applyPresence({ jid: 'a', typing: false, online: false, last_seen: 100 });
assert.equal(controller.presence.last_seen, 100);
handlers.applyPresence({ jid: 'a', typing: false, online: true, last_seen: null });
handlers.applyPresence({ jid: 'a', typing: false, online: null });
assert.equal(controller.presence.online, null);
handlers.applyPresence({ jid: 'a', typing: true, online: true });
connection('disconnected');
assert.deepEqual(controller.presence, { typing: false, online: null });
connection('connected'); connection('connected');
assert.deepEqual(subscribed, ['a', 'a']);
stop(); console.log('live events integration passed');
