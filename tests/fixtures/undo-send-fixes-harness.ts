/**
 * Arnés de los arreglos de «Deshacer envío»: controlador, borradores, cola y
 * menciones reales. Solo se sustituyen las fronteras (IPC, eventos, cuenta).
 */
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { MentionEntry } from '../../src/scripts/mentions-compose';
import type { Message, MessagesListResult, SendTextParams } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes-fixes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(
  "export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';",
  { filename: 'fixes-runtime.svelte.js', generate: 'client' },
).js.code.replaceAll("'svelte/internal/client'", JSON.stringify(CLIENT))
  .replaceAll('"svelte/internal/client"', JSON.stringify(CLIENT));
const runtime = await import(`data:text/javascript;base64,${Buffer.from(runtimeJs).toString('base64')}`) as {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
};

export const windowTarget = Object.assign(new EventTarget(), { __TAURI_INTERNALS__: {} });
export const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } as Record<string, string> },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
export const storage = new Map<string, string>();
Object.assign(globalThis, {
  window: windowTarget, document: documentTarget, HTMLElement: class {},
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  },
});

export interface Draft { chat_jid: string; text: string; mentions: MentionEntry[] }
export const out: { name: string; params: any }[] = [];
export const sent = (): SendTextParams[] => out.filter((call) => call.name === 'sendText').map((call) => call.params);
export const rust = {
  locked: false,
  hang: false,
  drafts: new Map<string, Draft>(),
  revisions: new Map<string, number>(),
  saved: (jid: string): string => rust.drafts.get(jid)?.text ?? '',
};

export function reply(id: string, jid: string, extra: Partial<Message> = {}): Message {
  return {
    id: id.replaceAll('-', '').toUpperCase(), chat_jid: jid, sender_jid: 'me', sender_name: 'Tú',
    from_me: true, timestamp: Date.now() / 1000, kind: 'text', text: null, caption: null, media: null,
    quoted: null, reactions: [], status: 'sent', edited: false, starred: false, ...extra,
  };
}

/** Puertas configurables para simular historial y respuestas lentas. */
export const net: {
  list: ((jid: string, before: string | null) => Promise<MessagesListResult>) | null;
  around: ((jid: string, id: string) => Promise<MessagesListResult>) | null;
} = { list: null, around: null };
export const emptyList = (messages: Message[] = []): MessagesListResult => ({
  messages, next_before: null, pinned: null,
});

const at = (path: string) => import.meta.resolve(path);
mock.module(at('../../src/lib/tauri/wa.ts'), () => ({
  waSendText: async (params: SendTextParams) => {
    out.push({ name: 'sendText', params });
    if (rust.locked) throw new Error('bloqueada');
    if (rust.hang) await new Promise(() => {});
    return { message: reply(params.client_id, params.chat_jid, { text: params.text }) };
  },
  waSendDropped: async (_index: number, jid: string, kind: string, _c: unknown, _r: unknown, clientId: string) => {
    out.push({ name: 'sendDropped', params: { jid } });
    return { message: reply(clientId, jid, { kind: kind as Message['kind'] }) };
  },
  waMessagesList: async ({ chat_jid, before }: { chat_jid: string; before?: string | null }) => {
    if (net.list) return net.list(chat_jid, before ?? null);
    return emptyList();
  },
  waMessagesAround: async ({ chat_jid, message_id }: { chat_jid: string; message_id: string }) => {
    if (net.around) return net.around(chat_jid, message_id);
    return emptyList();
  },
  waMessagesOlder: async () => ({ status: 'empty', messages: [], next_before: null }),
  waClearDropped: async () => {}, waMarkRead: async () => {}, waSetTyping: async () => {},
  waSubscribePresence: async () => {}, waSetPresence: async () => {}, waEnqueueDropped: async () => {},
  waPickAttachments: async () => ({ files: [], rejected: [], selected: 0 }),
  waRemoveAttachment: async () => {}, waStar: async () => {}, waDiscardAttachment: async () => {},
  waRetryAttachment: async () => ({ message: reply('retry', 'a') }),
  waReact: async (params: unknown) => { out.push({ name: 'react', params }); },
}));
mock.module(at('../../src/lib/tauri/wa-drafts.ts'), () => ({
  draftGeneration: async () => [1, 0],
  draftGet: async (_generation: number, jid: string) => {
    if (rust.locked) throw new Error('bloqueada');
    return structuredClone(rust.drafts.get(jid) ?? null);
  },
  draftUpdate: async (_generation: number, revision: number, draft: Draft) => {
    if (rust.locked || revision <= (rust.revisions.get(draft.chat_jid) ?? 0)) throw new Error('rechazado');
    rust.revisions.set(draft.chat_jid, revision);
    if (draft.text) rust.drafts.set(draft.chat_jid, structuredClone(draft));
    else rust.drafts.delete(draft.chat_jid);
  },
}));
mock.module(at('../../src/lib/tauri/notifications.ts'), () => ({ waSetActiveChat: async () => {} }));
mock.module(at('../../src/scripts/conversation-events.ts'), () => ({ startConversationEvents: () => () => {} }));
const mediaUi = { dropped: [] as unknown[], progress: {}, retrying: {}, viewer: null, dragging: false };
mock.module(at('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  mediaUi, clearDropped: () => {}, clearMediaUi: () => {}, startMediaEvents: () => () => {},
}));
mock.module(at('../../src/scripts/presence.ts'), () => ({ startPresence: () => () => {} }));
mock.module(at('../../src/scripts/failed-attachment-ui.ts'), () => ({
  createFailedAttachmentUi: () => ({ open() {}, invalidate() {}, upsert() {}, status() {}, start() {}, stop() {} }),
}));
const accountListeners = new Set<(change: { type: string }) => void>();
mock.module(at('../../src/scripts/account-reset.ts'), () => ({
  onAccountChange: (listener: (change: { type: string }) => void) => {
    accountListeners.add(listener);
    return () => accountListeners.delete(listener);
  },
  accountGeneration: () => 1,
}));

export const clock = (() => {
  let time = 1_000;
  let next = 0;
  const timers = new Map<number, { due: number; fn: () => void }>();
  return {
    now: () => time,
    setTimeout(fn: () => void, ms = 0): number { timers.set(++next, { due: time + ms, fn }); return next; },
    clearTimeout(handle: unknown): void { timers.delete(handle as number); },
    async advance(ms: number): Promise<void> {
      const end = time + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.due <= end).sort((x, y) => x[1].due - y[1].due)[0];
        if (!due) break;
        timers.delete(due[0]);
        time = Math.max(time, due[1].due);
        due[1].fn();
        await settle();
      }
      time = end;
      await settle();
    },
  };
})();

export async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((done) => setTimeout(done, 0));
    runtime.flushSync();
  }
}
export const debounce = async (): Promise<void> => { await new Promise((done) => setTimeout(done, 220)); await settle(); };

export const undoSendModule = await import('../../src/scripts/undo-send.ts');
undoSendModule.setUndoClock(clock);
export const undo = undoSendModule;

const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
const { mentionDrafts, rememberOutgoingMentions } = await import('../../src/scripts/mentions-state.ts');
export const { sendTurn } = await import('../../src/scripts/conversation-media-actions.ts');
export const { selectConversation } = await import('../../src/scripts/conversation-bus.ts');
export { mentionDrafts };

export const A = '34600000001@s.whatsapp.net';
export const B = '34600000002@s.whatsapp.net';
export const GROUP = '120363000000000001@g.us';
const selection = (jid: string) => ({
  jid, name: jid === A ? 'Ana' : jid === B ? 'Beto' : 'Grupo',
  kind: jid === GROUP ? 'group' as const : 'direct' as const,
});

export async function mount(jid = A) {
  let controller!: ReturnType<typeof createConversationController>;
  runtime.effectRoot(() => { controller = createConversationController(true); });
  const stop = controller.start();
  const open = async (next: string): Promise<void> => { controller.openSelection(selection(next)); await settle(); };
  await open(jid);
  async function type(display: string, entries: MentionEntry[] = []): Promise<void> {
    const chat = controller.chat!.jid;
    mentionDrafts.save(chat, display, entries);
    controller.setDraft(chat, display);
    await settle();
  }
  async function press(display: string, entries: MentionEntry[] = []): Promise<void> {
    const chat = controller.chat!.jid;
    await type(display, entries);
    const outgoing = rememberOutgoingMentions(chat, display, entries);
    void controller.send(outgoing.text);
    controller.setDraft(chat, '');
    await settle();
  }
  return { controller, open, type, press, stop: async () => { stop(); await settle(); } };
}

export function blockQueue(jid = A): () => Promise<void> {
  let open!: () => void;
  void sendTurn(jid, () => new Promise<void>((done) => { open = done; }));
  return async () => { open(); await settle(); };
}

/** Deja waMessagesList pendiente hasta que la prueba lo resuelva. */
export function deferList(): { resolve: (messages?: Message[]) => void } {
  let resolve!: (value: MessagesListResult) => void;
  const pending = new Promise<MessagesListResult>((done) => { resolve = done; });
  net.list = () => pending;
  return {
    resolve(messages: Message[] = []): void {
      net.list = null;
      resolve(emptyList(messages));
    },
  };
}

export async function lock(): Promise<void> {
  rust.locked = true;
  documentTarget.documentElement.dataset.locked = 'true';
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  await settle();
}
export async function unlock(): Promise<void> {
  rust.locked = false;
  documentTarget.documentElement.dataset.locked = 'false';
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));
  await settle();
}
export async function accountReset(): Promise<void> {
  rust.drafts.clear();
  rust.revisions.clear();
  for (const listener of [...accountListeners]) listener({ type: 'reset' });
  await settle();
}
