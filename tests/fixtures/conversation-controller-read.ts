import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { MessagesListResult } from '../../src/types/wa';

const linux = process.argv[2] === 'linux';
Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });
const resolve = (path: string) => import.meta.resolve(path);
const frames = new Map<number, () => void>();
let nextFrame = 0;
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: {
    dataset: { waState: 'connected', locked: 'false' },
    classList: { contains: (name: string) => linux && name === 'platform-linux' },
  },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(globalThis, {
  window: new EventTarget(), document: documentTarget, HTMLElement: class {},
  requestAnimationFrame: (run: () => void) => { frames.set(++nextFrame, run); return nextFrame; },
  cancelAnimationFrame: (id: number) => { frames.delete(id); },
});
const reads: string[] = [];
const pending = new Map<string, (result: MessagesListResult) => void>();
let failing = false;
const page: MessagesListResult = { messages: [], next_before: null, pinned: null };
mock.module(resolve('../../src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async () => {}, waSetTyping: async () => {}, waSubscribePresence: async () => {},
  waMarkRead: async (jid: string) => { reads.push(jid); },
  waMessagesList: ({ chat_jid }: { chat_jid: string }) => failing
    ? Promise.reject(new Error('sin sidecar'))
    : new Promise<MessagesListResult>((done) => { pending.set(chat_jid, done); }),
}));
mock.module(resolve('../../src/lib/tauri/notifications.ts'), () => ({ waSetActiveChat: async () => {} }));
mock.module(resolve('../../src/scripts/conversation-events.ts'), () => ({ startConversationEvents: () => () => {} }));
mock.module(resolve('../../src/scripts/conversation-media-state.svelte.ts'), () => ({ clearDropped: () => {}, clearMediaUi: () => {}, mediaUi: { dropped: [] }, startMediaEvents: () => () => {} }));
mock.module(resolve('../../src/scripts/presence.ts'), () => ({ startPresence: () => () => {} }));
const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');

const wait = (ms = 5) => new Promise((done) => setTimeout(done, ms));
async function paint(): Promise<void> {
  const queued = [...frames.values()];
  frames.clear();
  queued.forEach((run) => run());
  await wait();
}
async function arrive(jid: string): Promise<void> { pending.get(jid)!(page); await wait(); }
const chat = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });
const controller = createConversationController(true);
const stop = controller.start();

// Sin caché: ni al abrir ni al pintar el hueco; una vez, tras la primera página.
controller.openSelection(chat('a'));
assert.equal(controller.painted, !linux);
await paint();
assert.deepEqual(reads, []);
await arrive('a');
assert.deepEqual(reads.splice(0), ['a']);

// La primera página llega antes de pintar: en Linux espera a que se vea.
controller.openSelection(chat('b'));
await arrive('b');
assert.deepEqual(reads, linux ? [] : ['b']);
await paint();
assert.deepEqual(reads.splice(0), ['b']);

// Con caché: se sigue esperando a la página, y se marca una sola vez.
controller.openSelection(chat('a'));
await paint();
assert.deepEqual(reads, []);
await arrive('a');
assert.deepEqual(reads.splice(0), ['a']);

// Cambio rápido A→B: A no se marca, aunque su página llegara antes de pintarse.
controller.openSelection(null);
controller.openSelection(chat('c'));
await arrive('c');
reads.length = 0;
controller.openSelection(chat('d'));
await paint();
assert.deepEqual(reads, []);
await arrive('d');
assert.deepEqual(reads.splice(0), ['d']);

// Primera página fallida: no se marca.
failing = true;
controller.openSelection(chat('e'));
await paint();
await wait(1000);
assert.equal(controller.loadError, true);
assert.deepEqual(reads, []);

stop();
console.log('read marking passed');
