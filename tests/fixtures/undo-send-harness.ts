/**
 * Arnés de «Deshacer envío»: controlador, borradores, outbox y turnos reales;
 * solo se sustituyen las fronteras (IPC, eventos, cuenta). El almacén de
 * borradores imita al de Rust: rechaza escrituras y envíos con la app bloqueada.
 * Un escenario por proceso, porque mock.module es global.
 */
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { MentionEntry } from '../../src/scripts/mentions-compose';
import type { Attachment, Message, SendTextParams } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(
  "export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';",
  { filename: 'undo-runtime.svelte.js', generate: 'client' },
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
/** Preferencia guardada; `null` = la persona nunca tocó el ajuste. */
export const storage = new Map<string, string>();
Object.assign(globalThis, {
  window: windowTarget, document: documentTarget, HTMLElement: class {},
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  },
});

export interface Draft { chat_jid: string; text: string; mentions: MentionEntry[] }
/** Orden de todo lo que sale hacia el proceso nativo. */
export const out: { name: string; params: any }[] = [];
export const sent = (): SendTextParams[] => out.filter((call) => call.name === 'sendText').map((call) => call.params);
export const rust = {
  locked: false,
  /** Deja el envío sin respuesta, como un sidecar lento. */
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

const at = (path: string) => import.meta.resolve(path);
mock.module(at('../../src/lib/tauri/wa.ts'), () => ({
  waSendText: async (params: SendTextParams) => {
    out.push({ name: 'sendText', params });
    if (rust.locked) throw new Error('bloqueada');
    if (rust.hang) await new Promise(() => {});
    return { message: reply(params.client_id, params.chat_jid, { text: params.text }) };
  },
  waSendDropped: async (index: number, jid: string, kind: string, _c: unknown, _r: unknown, clientId: string) => {
    out.push({ name: 'sendDropped', params: { index, jid } });
    return { message: reply(clientId, jid, { kind: kind as Message['kind'] }) };
  },
  waMessagesList: async () => ({ messages: [], next_before: null, pinned: null }),
  waMessagesAround: async () => ({ messages: [], next_before: null, pinned: null }),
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
export const mediaUi = { dropped: [] as Attachment[], progress: {}, retrying: {}, viewer: null, dragging: false };
mock.module(at('../../src/scripts/conversation-media-state.svelte.ts'), () => ({
  mediaUi, clearDropped: () => {}, clearMediaUi: () => { mediaUi.dropped = []; }, startMediaEvents: () => () => {},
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

/** Reloj falso: solo avanza cuando la prueba lo dice. */
export const clock = (() => {
  let time = 1_000;
  let next = 0;
  const timers = new Map<number, { due: number; fn: () => void }>();
  return {
    now: () => time,
    setTimeout(fn: () => void, ms = 0): number { timers.set(++next, { due: time + ms, fn }); return next; },
    clearTimeout(handle: unknown): void { timers.delete(handle as number); },
    /** El equipo se durmió: pasa el tiempo sin que salte ningún temporizador. */
    jump(ms: number): void { time += ms; },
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
/** Espera real para el guardado del borrador (150 ms tras la última tecla). */
export const debounce = async (): Promise<void> => { await new Promise((done) => setTimeout(done, 220)); await settle(); };

/** Contrato de `src/scripts/undo-send.ts`. */
export interface UndoApi {
  setUndoClock(value: unknown): void;
  pendingUndo(jid: string): { seconds: number } | null;
  undoSend(jid: string): boolean;
  releaseSend(jid: string): unknown;
  releaseAllSends(): Promise<void>;
  onUndoChange(listener: () => void): () => void;
}
const undoPath = '../../src/scripts/undo-send.ts';
/** Carga dinámica: mientras el módulo no exista fallan los escenarios, no la compilación. */
export async function loadUndo(): Promise<UndoApi> {
  const api = await import(undoPath) as UndoApi;
  api.setUndoClock(clock);
  return api;
}

const { createConversationController } = await import('../../src/scripts/conversation-controller.svelte.ts');
const { mentionDrafts, rememberOutgoingMentions } = await import('../../src/scripts/mentions-state.ts');
export const { sendTurn } = await import('../../src/scripts/conversation-media-actions.ts');
export const { selectConversation } = await import('../../src/scripts/conversation-bus.ts');
export { mentionDrafts };

export const A = '34600000001@s.whatsapp.net';
export const B = '34600000002@s.whatsapp.net';
const selection = (jid: string) => ({ jid, name: jid === A ? 'Ana' : 'Beto', kind: 'direct' as const });

export async function mount(jid = A) {
  try { await loadUndo(); } catch { /* El escenario «apagado» funciona sin el módulo. */ }
  let controller!: ReturnType<typeof createConversationController>;
  runtime.effectRoot(() => { controller = createConversationController(true); });
  const stop = controller.start();
  const open = async (next: string): Promise<void> => { controller.openSelection(selection(next)); await settle(); };
  await open(jid);
  /** Lo mismo que hace el compositor al pulsar Intro. */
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

/** Bloqueo hecho por Rust (temporizador o sistema): la ventana se entera después. */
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
export async function connection(state: string): Promise<void> {
  documentTarget.documentElement.dataset.waState = state;
  windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state } }));
  await settle();
}
/** Cambio de cuenta: Rust descarta sus borradores antes de avisar. */
export async function accountReset(): Promise<void> {
  rust.drafts.clear();
  rust.revisions.clear();
  for (const listener of [...accountListeners]) listener({ type: 'reset' });
  await settle();
}
