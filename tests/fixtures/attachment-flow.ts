/** Controlador y store reales con IPC sintético. Se ejecuta aparte: mock.module es global. */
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
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

type Args = Record<string, any>;
const calls: { cmd: string; args: Args }[] = [];
let failing: number[] = [];
let beforeSend: ((args: Args) => Promise<void> | void) | null = null;
const reply = (clientId: string, jid: string, kind: string, caption: string | null): Message => ({
  id: clientId.replaceAll('-', '').toUpperCase(), chat_jid: jid, sender_jid: '', sender_name: 'Demo',
  from_me: true, timestamp: Math.floor(Date.now() / 1000), kind: kind as Message['kind'],
  text: null, caption, media: null, quoted: null, reactions: [], status: 'sent', edited: false, starred: false,
});
async function invoke(cmd: string, args: Args = {}): Promise<unknown> {
  calls.push({ cmd, args });
  if (cmd === 'wa_messages_list') return { messages: [], next_before: null, pinned: null };
  if (cmd === 'wa_send_dropped') {
    await beforeSend?.(args);
    if (failing.includes(args.index)) throw new Error('rechazado');
    return { message: reply(args.clientId, args.chatJid, args.kind, args.caption) };
  }
  if (cmd === 'wa_send_text') {
    const p = args.params;
    return { message: { ...reply(p.client_id, p.chat_jid, 'text', null), text: p.text } };
  }
  if (cmd === 'wa_retry_attachment') {
    return { message: reply(args.clientId, 'demo-a@s.whatsapp.net', 'image', null) };
  }
  return {};
}
const real = await import('@tauri-apps/api/core');
mock.module('@tauri-apps/api/core', () => ({ ...real, invoke, convertFileSrc: (path: string) => path }));
mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {}, emit: async () => {} }));
const resolve = (path: string) => import.meta.resolve(path);
mock.module(resolve('../../src/scripts/conversation-events.ts'), () => ({ startConversationEvents: () => () => {} }));
mock.module(resolve('../../src/scripts/presence.ts'), () => ({ startPresence: () => () => {} }));

const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
const { mediaUi } = await import('../../src/scripts/conversation-media-state.svelte.ts');

const wait = () => new Promise((done) => setTimeout(done, 5));
const a = { jid: 'demo-a@s.whatsapp.net', name: 'Demo A', kind: 'direct' as const };
const b = { jid: 'demo-b@s.whatsapp.net', name: 'Demo B', kind: 'direct' as const };
const tray = (...kinds: Attachment['kind'][]): Attachment[] => kinds.map((kind, index) => ({
  batchId: 'demo', index, name: `demo-${index}`, kind, size: 1024, preview: null,
}));
const controller = createConversationController(true);
const stop = controller.start();
const sends = () => calls.filter((call) => call.cmd === 'wa_send_dropped').map((call) => call.args);
const texts = () => calls.filter((call) => call.cmd === 'wa_send_text').map((call) => call.args.params);
async function open(chat: typeof a, draft: string, ...kinds: Attachment['kind'][]) {
  controller.openSelection(chat);
  await wait();
  controller.setDraft(chat.jid, draft);
  mediaUi.dropped = tray(...kinds);
  calls.length = 0;
  failing = [];
  beforeSend = null;
}
const fresh = (n: number) => ({ ...a, jid: `demo-${n}@s.whatsapp.net` });

const scenarios: Record<string, () => Promise<void>> = {
  async 'solo audios: texto aparte una sola vez'() {
    const chat = fresh(1);
    await open(chat, 'hola', 'audio', 'audio');
    await controller.sendDropped('document'); await wait();
    assert.deepEqual(sends().map((s) => s.caption), [null, null]);
    assert.deepEqual(texts().map((t) => t.text), ['hola']);
    assert.equal(controller.getDraft(chat.jid), '');
    assert.equal(mediaUi.dropped.length, 0);
  },
  async 'audio y foto: pie en la foto, sin texto aparte'() {
    await open(fresh(2), 'hola', 'audio', 'image');
    await controller.sendDropped('document'); await wait();
    assert.deepEqual(sends().map((s) => s.caption), [null, 'hola']);
    assert.equal(texts().length, 0);
  },
  async 'respuesta citada una sola vez con texto aparte'() {
    await open(fresh(3), 'hola', 'audio', 'audio');
    const quoted = reply('11111111-1111-4111-8111-111111111111', fresh(3).jid, 'text', null);
    controller.setReply(quoted);
    assert.ok(controller.replyTo);
    await controller.sendDropped('document'); await wait();
    const used = [...sends().map((s) => s.replyTo), ...texts().map((t) => t.reply_to)].filter(Boolean);
    assert.deepEqual(used, [quoted.id]);
    assert.equal(controller.replyTo, null);
  },
  async 'todo falla: el texto queda en la burbuja'() {
    // Descartar devuelve el texto solo si el borrador está vacío.
    for (const [n, typed, expected] of [[4, '', 'hola'], [9, 'otro', 'otro']] as const) {
      const chat = fresh(n);
      await open(chat, 'hola', 'image', 'image');
      failing = [0, 1];
      await controller.sendDropped('document'); await wait();
      assert.equal(controller.getDraft(chat.jid), '');
      const bubble = controller.messages.find((m) => m.caption === 'hola');
      assert.equal(bubble?.status, 'failed');
      controller.setDraft(chat.jid, typed);
      window.dispatchEvent(new CustomEvent('wa-attachment-discard', { detail: bubble }));
      await wait();
      assert.equal(controller.getDraft(chat.jid), expected);
      assert.equal(controller.messages.some((m) => m.id === bubble!.id), false);
    }
  },
  async 'fallo, reintento y un único texto'() {
    const chat = fresh(8);
    await open(chat, 'hola', 'image');
    failing = [0];
    await controller.sendDropped('document'); await wait();
    assert.equal(controller.getDraft(chat.jid), '');
    const failed = controller.messages.find((m) => m.caption === 'hola');
    assert.equal(failed?.status, 'failed');
    controller.retryMessage(failed!); await wait();
    assert.equal(calls.filter((call) => call.cmd === 'wa_retry_attachment').length, 1);
    assert.equal(sends().filter((s) => s.caption === 'hola').length, 1);
    assert.equal(texts().length, 0);
    assert.equal(controller.getDraft(chat.jid), '');
    assert.equal(controller.messages.filter((m) => m.id === failed!.id).length, 1);
    assert.equal(controller.messages.find((m) => m.id === failed!.id)?.status, 'sent');
  },
  async 'reintento con el mismo clientId y sin duplicar'() {
    await open(fresh(5), '', 'image', 'image');
    failing = [1];
    await controller.sendDropped('document'); await wait();
    const clientId = sends()[1]!.clientId as string;
    const id = clientId.replaceAll('-', '').toUpperCase();
    const failed = controller.messages.find((m) => m.id === id);
    assert.equal(failed?.status, 'failed', 'falta la burbuja fallida');
    controller.retryMessage(failed!); await wait();
    const retries = calls.filter((call) => call.cmd === 'wa_retry_attachment');
    assert.deepEqual(retries.map((call) => call.args.clientId), [clientId]);
    assert.equal(sends().length, 2);
    assert.equal(controller.messages.filter((m) => m.id === id).length, 1);
    assert.equal(controller.messages.find((m) => m.id === id)?.status, 'sent');
  },
  async 'fallo en medio: los demás siguen y la bandeja queda vacía'() {
    const chat = fresh(7);
    await open(chat, 'hola', 'image', 'image', 'image');
    failing = [1];
    await controller.sendDropped('document'); await wait();
    assert.deepEqual(sends().map((s) => [s.index, s.caption]), [[0, 'hola'], [1, null], [2, null]]);
    assert.equal(new Set(sends().map((s) => s.clientId)).size, 3);
    assert.equal(mediaUi.dropped.length, 0);
    assert.equal(controller.getDraft(chat.jid), '');
    assert.equal(controller.messages.length, 3);
    assert.equal(controller.messages.filter((m) => m.status === 'failed').length, 1);
  },
  async 'cambio de chat durante el envío'() {
    await open(fresh(6), 'hola', 'image', 'image');
    let release!: () => void;
    beforeSend = (args) => args.index === 0 ? new Promise<void>((done) => { release = done; }) : undefined;
    const running = controller.sendDropped('document');
    await wait();
    controller.openSelection(b); await wait();
    controller.setDraft(b.jid, 'borrador de B');
    release(); await running; await wait();
    assert.ok(sends().every((s) => s.chatJid === fresh(6).jid));
    assert.ok(texts().every((t) => t.chat_jid === fresh(6).jid));
    assert.ok(controller.messages.every((m) => m.chat_jid === b.jid));
    assert.equal(controller.getDraft(b.jid), 'borrador de B');
    assert.equal(mediaUi.dropped.length, 0);
  },
};

const name = process.argv[2] ?? '';
assert.ok(scenarios[name], 'escenario desconocido');
await scenarios[name]();
stop();
console.log('ok');
process.exit(0);
