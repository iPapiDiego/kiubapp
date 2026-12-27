/** Voz: la respuesta de waVoiceSend y la demo van al panel que muestra el chat de la nota. */
import { afterEach, describe, expect, test, mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Message } from '../../../src/types/wa';

Bun.plugin({ name: 'svelte-runes-voice-routing', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

interface Deferred<T> { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const msg = (id: string, jid: string, extra: Partial<Message> = {}): Message => ({
  id, chat_jid: jid, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp: 1,
  kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
  status: null, edited: false, starred: false, ...extra,
});

let status: { state: string; elapsed_ms: number; level: number } = { state: 'idle', elapsed_ms: 0, level: 0 };
let sendGate: Deferred<{ message: Message }> | null = null;
let sentReplyTo: string | null = null;
let startedChats: string[] = [];
const audio: string[] = [];
mock.module('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, args: any = {}) => {
    if (cmd === 'wa_voice_start') { startedChats.push(args.chatJid); return { state: 'recording', elapsed_ms: 0, level: 0 }; }
    if (cmd === 'wa_voice_status') return status;
    if (cmd === 'wa_voice_cancel') { audio.push('cancel'); return { state: 'idle', elapsed_ms: 0, level: 0 }; }
    if (cmd === 'wa_voice_pause' || cmd === 'wa_voice_resume') return status;
    if (cmd === 'wa_voice_send') {
      sentReplyTo = args.replyTo ?? null;
      if (!sendGate) throw new Error('sin envío preparado');
      return sendGate.promise;
    }
    return null;
  },
  convertFileSrc: (p: string) => p, isTauri: () => true, Channel: class {}, Resource: class {}, transformCallback: () => 0,
}));
mock.module('@tauri-apps/api/event', () => ({
  listen: async () => () => {}, emit: async () => {}, once: async () => () => {},
}));

const { acquirePanelVoice } = await import('../../../src/scripts/conversation-panel-voice');

interface PanelState {
  chat: string | null;
  messages: Message[];
  reply: Message | null;
  scheduled: { id: string; jid: string }[];
  notice: string;
}
function makePanel(chat: string | null): PanelState {
  return { chat, messages: [], reply: null, scheduled: [], notice: '' };
}
function acquire(panel: PanelState, native = true) {
  const acquired = acquirePanelVoice({
    native,
    platform: 'macos',
    chatJid: () => panel.chat,
    getMessages: () => panel.messages,
    setMessages: (messages) => { panel.messages = messages; },
    getReply: () => panel.reply,
    clearReply: () => { panel.reply = null; },
    scheduleDemo: (id, jid) => { panel.scheduled.push({ id, jid }); },
    notice: {
      getNotice: () => panel.notice,
      setNotice: (value) => { panel.notice = value; },
    },
  });
  const stop = acquired.attach();
  return { voice: acquired.voice, stop };
}

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop();
  sendGate = null; sentReplyTo = null; startedChats = []; audio.length = 0;
  status = { state: 'idle', elapsed_ms: 0, level: 0 };
});
const wait = (ms = 20): Promise<void> => new Promise((done) => setTimeout(done, ms));
const acquireTracked = (panel: PanelState, native = true) => {
  const result = acquire(panel, native);
  stops.push(result.stop);
  return result;
};

describe('3e-4 · respuesta de voz al chat de la nota', () => {
  test('éxito: A abierto en el otro panel recibe la burbuja enviada y no el panel que cambió a C', async () => {
    const p1 = makePanel('a');
    const p2 = makePanel(null);
    const v1 = acquireTracked(p1);
    p1.reply = msg('cita-a', 'a');
    p2.reply = msg('cita-c', 'c');
    await v1.voice.start();
    await wait(10);
    sendGate = deferred();
    const sending = v1.voice.send();
    const pending = p1.messages.find((m) => m.chat_jid === 'a' && m.kind === 'voice')!;
    expect(pending).toBeDefined();
    expect(pending.quoted?.id).toBe('cita-a');
    expect(p1.reply).toBeNull();
    expect(p2.reply?.id).toBe('cita-c');
    p1.chat = 'c';
    p1.messages = [msg('m-c', 'c')];
    v1.voice.onChatChange('c');
    p2.chat = 'a';
    p2.messages = [pending];
    const v2 = acquireTracked(p2);
    v2.voice.onChatChange('a');
    sendGate.resolve({ message: msg('enviada-a', 'a', { from_me: true, kind: 'voice', status: 'sent' }) });
    await sending;
    await wait(10);
    expect(p2.messages.some((m) => m.chat_jid === 'a' && m.status === 'sent')).toBe(true);
    expect(p1.messages.map((m) => m.id)).toEqual(['m-c']);
    expect(sentReplyTo).toBe('cita-a');
  });

  test('error: A abierto en el otro panel recibe la burbuja fallida y no el panel C', async () => {
    const p1 = makePanel('a');
    const p2 = makePanel(null);
    const v1 = acquireTracked(p1);
    await v1.voice.start();
    await wait(10);
    sendGate = deferred();
    const sending = v1.voice.send();
    const pending = p1.messages.find((m) => m.chat_jid === 'a' && m.kind === 'voice')!;
    p1.chat = 'c';
    p1.messages = [msg('m-c', 'c')];
    v1.voice.onChatChange('c');
    p2.chat = 'a';
    p2.messages = [pending];
    const v2 = acquireTracked(p2);
    v2.voice.onChatChange('a');
    sendGate.reject(new Error('sin red'));
    await sending;
    await wait(10);
    expect(p2.messages.find((m) => m.id === pending.id)?.status).toBe('failed');
    expect(p1.messages.map((m) => m.id)).toEqual(['m-c']);
    expect(p2.notice).toMatch(/nota de voz/i);
    expect(p1.notice).toBe('');
    v2.voice.dismissError();
    expect(p2.notice).toBe('');
  });

  test('A en ningún panel: ni éxito ni error escriben en otro chat', async () => {
    for (const fail of [false, true]) {
      const p1 = makePanel('a');
      const v1 = acquireTracked(p1);
      await v1.voice.start();
      await wait(10);
      sendGate = deferred();
      const sending = v1.voice.send();
      p1.chat = 'c';
      p1.messages = [msg('m-c', 'c')];
      v1.voice.onChatChange('c');
      if (fail) sendGate.reject(new Error('sin red'));
      else sendGate.resolve({ message: msg('enviada-a', 'a', { from_me: true, kind: 'voice', status: 'sent' }) });
      await sending;
      await wait(10);
      expect(p1.messages.map((m) => m.id)).toEqual(['m-c']);
      for (const stop of stops.splice(0).reverse()) stop();
      sendGate = null;
    }
  });

  test('cambio de lado durante la subida: la burbuja acaba en el panel que ahora muestra A', async () => {
    const p1 = makePanel('a');
    const p2 = makePanel('b');
    p2.messages = [msg('m-b', 'b')];
    const v1 = acquireTracked(p1);
    const v2 = acquireTracked(p2);
    await v1.voice.start();
    await wait(10);
    sendGate = deferred();
    const sending = v1.voice.send();
    p2.messages = p1.messages;
    p1.chat = 'b';
    p1.messages = [msg('m-b', 'b')];
    p2.chat = 'a';
    v1.voice.onChatChange('b');
    v2.voice.onChatChange('a');
    sendGate.resolve({ message: msg('enviada-a', 'a', { from_me: true, kind: 'voice', status: 'sent' }) });
    await sending;
    await wait(10);
    expect(p2.messages.some((m) => m.chat_jid === 'a' && m.status === 'sent')).toBe(true);
    expect(p1.messages.map((m) => m.id)).toEqual(['m-b']);
  });

  test('demo: la nota termina en el panel que muestra su chat, no en el primero', async () => {
    const p1 = makePanel('a');
    const p2 = makePanel(null);
    const v1 = acquireTracked(p1, false);
    await v1.voice.start();
    await wait(10);
    const sending = v1.voice.send();
    p1.chat = 'c';
    p1.messages = [msg('m-c', 'c')];
    v1.voice.onChatChange('c');
    p2.chat = 'a';
    const v2 = acquireTracked(p2, false);
    v2.voice.onChatChange('a');
    await sending;
    await wait(520);
    expect(p2.scheduled).toHaveLength(1);
    expect(p2.scheduled[0]!.jid).toBe('a');
    expect(p1.scheduled).toHaveLength(0);
  });
});

describe('3e-4 · grabación recuperada al recargar', () => {
  test('un solo panel la recupera y puede cancelarla; leer no cambia el estado', async () => {
    status = { state: 'recording', elapsed_ms: 1200, level: 10 };
    const p1 = makePanel('a');
    const v1 = acquireTracked(p1);
    await wait(30);
    expect(v1.voice.active).toBe(true);
    expect(v1.voice.active).toBe(true);
    expect(audio).toEqual([]);
    v1.voice.cancel();
    await wait(10);
    expect(audio.length).toBeGreaterThan(0);
    expect(v1.voice.active).toBe(false);
  });

  test('con dos paneles no se atribuye a ninguno por orden de lectura', async () => {
    for (const readRightFirst of [false, true]) {
      status = { state: 'recording', elapsed_ms: 1200, level: 10 };
      audio.length = 0;
      const p1 = makePanel('a');
      const p2 = makePanel('b');
      const v1 = acquireTracked(p1);
      await wait(30);
      const v2 = acquireTracked(p2);
      await wait(10);
      if (readRightFirst) {
        expect(v2.voice.active).toBe(false);
        expect(v1.voice.active).toBe(false);
      } else {
        expect(v1.voice.active).toBe(false);
        expect(v2.voice.active).toBe(false);
        expect(v1.voice.active).toBe(false);
        expect(v2.voice.active).toBe(false);
      }
      expect(audio).toEqual([]);
      for (const stop of stops.splice(0).reverse()) stop();
      audio.length = 0;
    }
  });
});
