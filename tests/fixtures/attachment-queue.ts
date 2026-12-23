/** Cola de salida de adjuntos con controlador real e IPC sintético (proceso aparte). */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Attachment, Message } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });
const windowTarget = Object.assign(new EventTarget(), { __TAURI_INTERNALS__: {} });
const view = { hidden: false };
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true,
  querySelector: (selector: string) => (selector === '#chats-view' ? view : null),
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

type Args = Record<string, any>;
const calls: { cmd: string; args: Args }[] = [];
const events = new Map<string, (event: { payload: unknown }) => void>();
let failing: number[] = [];
let failEnqueue = false;
let gate: Promise<void> | null = null;
const reply = (clientId: string, jid: string, kind: string): Message => ({
  id: clientId.replaceAll('-', '').toUpperCase(), chat_jid: jid, sender_jid: '', sender_name: 'Demo',
  from_me: true, timestamp: Math.floor(Date.now() / 1000), kind: kind as Message['kind'],
  text: null, caption: null, media: null, quoted: null, reactions: [], status: 'sent', edited: false, starred: false,
});
async function invoke(cmd: string, args: Args = {}): Promise<unknown> {
  calls.push({ cmd, args });
  if (cmd === 'wa_messages_list') return { messages: [], next_before: null, pinned: null };
  if (cmd === 'wa_enqueue_dropped' && failEnqueue) throw new Error('rechazado');
  if (cmd === 'wa_send_dropped') {
    if (gate && args.index === 0) await gate;
    if (failing.includes(args.index)) throw new Error('rechazado');
    return { message: reply(args.clientId, args.chatJid, args.kind) };
  }
  if (cmd === 'wa_send_text') {
    const p = args.params;
    return { message: { ...reply(p.client_id, p.chat_jid, 'text'), text: p.text } };
  }
  if (cmd === 'wa_retry_attachment') return { message: reply(args.clientId, 'demo-a@s.whatsapp.net', 'image') };
  return {};
}
const real = await import('@tauri-apps/api/core');
mock.module('@tauri-apps/api/core', () => ({ ...real, invoke, convertFileSrc: (path: string) => path }));
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => { events.set(name, handler); return () => {}; },
  emit: async () => {},
}));
const resolve = (path: string) => import.meta.resolve(path);
mock.module(resolve('../../src/scripts/conversation-events.ts'), () => ({ startConversationEvents: () => () => {} }));
mock.module(resolve('../../src/scripts/presence.ts'), () => ({ startPresence: () => () => {} }));

const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
const { mediaUi } = await import('../../src/scripts/conversation-media-state.svelte.ts');

const wait = () => new Promise((done) => setTimeout(done, 5));
const a = { jid: 'demo-a@s.whatsapp.net', name: 'Demo A', kind: 'direct' as const };
const b = { jid: 'demo-b@s.whatsapp.net', name: 'Demo B', kind: 'direct' as const };
const tray = (batchId: string, count: number): Attachment[] => Array.from({ length: count }, (_, index) => ({
  batchId, index, name: `demo-${index}`, kind: 'image' as const, size: 1024, preview: null,
}));
const drop = (files: Attachment[], chatJid: string) =>
  events.get('wa://files-dropped')!({ payload: { files, chatJid } });
const named = (cmd: string) => calls.filter((call) => call.cmd === cmd).map((call) => call.args);
const order = () => calls.filter((call) => call.cmd === 'wa_send_dropped' || call.cmd === 'wa_send_text')
  .map((call) => (call.cmd === 'wa_send_text' ? call.args.params.text : `${call.args.batchId}:${call.args.index}`));

const controller = createConversationController(true);
const stop = controller.start();
controller.openSelection(a);
await wait();
function hold(): () => void {
  let release!: () => void;
  gate = new Promise<void>((done) => { release = done; });
  return () => { gate = null; release(); };
}
async function start(count: number, draft = '') {
  controller.setDraft(a.jid, draft);
  mediaUi.dropped = tray('lote-1', count);
  calls.length = 0;
  const release = hold();
  const running = controller.sendDropped('document');
  await wait();
  return { running, release };
}

const scenarios: Record<string, () => Promise<void>> = {
  async 'un solo traspaso con todo el lote antes de subir'() {
    const { running, release } = await start(3, 'hola');
    const handoff = named('wa_enqueue_dropped');
    assert.equal(handoff.length, 1);
    assert.equal(handoff[0]!.batchId, 'lote-1');
    assert.deepEqual(handoff[0]!.items.map((i: Args) => [i.index, i.chatJid, i.kind, i.caption]),
      [[0, a.jid, 'image', 'hola'], [1, a.jid, 'image', null], [2, a.jid, 'image', null]]);
    assert.ok(calls.findIndex((c) => c.cmd === 'wa_enqueue_dropped') < calls.findIndex((c) => c.cmd === 'wa_send_dropped'));
    release(); await running;
  },
  async 'cambio de chat y de sección a mitad de envío'() {
    const { running, release } = await start(3);
    controller.openSelection(b); await wait();
    view.hidden = true; windowTarget.dispatchEvent(new CustomEvent('shell-view-changed')); await wait();
    assert.ok(named('wa_clear_dropped').every((args) => args.batchId !== 'lote-1'));
    release(); await running; await wait();
    assert.deepEqual(order(), ['lote-1:0', 'lote-1:1', 'lote-1:2']);
  },
  async 'arrastre nuevo y texto a mitad de envío, en orden'() {
    const { running, release } = await start(2);
    drop(tray('lote-2', 1), a.jid);
    assert.equal(mediaUi.dropped.length, 1);
    void controller.send('entre medias'); await wait();
    assert.ok(controller.messages.some((m) => m.text === 'entre medias'), 'el texto se ve al momento');
    const second = controller.sendDropped('document');
    void controller.send('al final'); await wait();
    assert.deepEqual(order(), ['lote-1:0']);
    release(); await running; await second; await wait();
    assert.deepEqual(order(), ['lote-1:0', 'lote-1:1', 'entre medias', 'lote-2:0', 'al final']);
  },
  async 'fallo y reintento tras cambiar de chat'() {
    failing = [1];
    const { running, release } = await start(2);
    controller.openSelection(b); await wait();
    release(); await running; await wait();
    controller.openSelection(a); await wait();
    const failed = controller.messages.find((m) => m.status === 'failed');
    assert.ok(failed, 'la burbuja fallida sigue en su chat');
    controller.retryMessage(failed); await wait();
    assert.equal(named('wa_retry_attachment').length, 1);
    assert.equal(controller.messages.find((m) => m.id === failed.id)?.status, 'sent');
  },
  async 'soltado en otro chat se descarta'() {
    controller.openSelection(b); await wait();
    calls.length = 0;
    drop(tray('lote-a', 1), a.jid);
    assert.equal(mediaUi.dropped.length, 0);
    assert.deepEqual(named('wa_clear_dropped').map((args) => args.batchId), ['lote-a']);
  },
  async 'Rust recibe el chat activo'() {
    calls.length = 0;
    controller.openSelection(b); await wait();
    assert.ok(named('wa_clear_dropped').some((args) => args.chatJid === b.jid && args.active === true));
  },
  async 'si el traspaso falla no se pierde nada'() {
    failEnqueue = true;
    controller.setDraft(a.jid, 'hola');
    mediaUi.dropped = tray('lote-1', 2);
    calls.length = 0;
    await controller.sendDropped('document'); await wait();
    assert.equal(named('wa_send_dropped').length, 0);
    assert.equal(mediaUi.dropped.length, 2);
    assert.equal(controller.getDraft(a.jid), 'hola');
    assert.equal(controller.messages.length, 0);
  },
  async 'bloquear corta la cola'() {
    const { running, release } = await start(3);
    windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    release(); await running; await wait();
    assert.deepEqual(order(), ['lote-1:0']);
    const { uploads } = await import('../../src/scripts/conversation-media-actions.ts');
    assert.equal(uploads.merge(a.jid, []).length, 0);
  },
  async 'descartar avisa al sidecar con el chat'() {
    failing = [0];
    const { running, release } = await start(1);
    release(); await running; await wait();
    const failed = controller.messages.find((m) => m.status === 'failed')!;
    windowTarget.dispatchEvent(new CustomEvent('wa-attachment-discard', { detail: failed })); await wait();
    assert.deepEqual(named('wa_discard_attachment').map((args) => args.chatJid), [a.jid]);
  },
};

const name = process.argv[2] ?? '';
assert.ok(scenarios[name], 'escenario desconocido');
await scenarios[name]();
stop();
console.log('ok');
process.exit(0);
