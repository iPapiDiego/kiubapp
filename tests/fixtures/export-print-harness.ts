import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import type { Message } from '../../src/types/wa';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const CLIENT_URL = url('node_modules/svelte/src/internal/client/index.js');
const SVELTE_URL = url('node_modules/svelte/src/index-client.js');
const MODEL_URL = url('src/scripts/export-model.ts');

type PreparedPhoto =
  | { status: 'ok'; url: string }
  | { status: 'load-failed' }
  | { status: 'reduce-failed'; url: string };

interface Harness {
  items: Map<string, Message>;
  chat: string | null;
  conversation: { jid: string; name: string; kind: string } | null;
  presentationActive: boolean;
  native: boolean;
  printCalls: number;
  printImpl: () => Promise<void>;
  localPhotos: Map<string, { url: string; kind: 'preview' | 'original' }>;
  localImpl: ((chatJid: string, messageId: string, mime: string) => Promise<{ url: string; kind: 'preview' | 'original' } | null>) | null;
  localCalls: string[];
  localActive: number;
  localMax: number;
  thumbs: Map<string, string>;
  thumbImpl: ((message: Message) => Promise<string | null>) | null;
  thumbCalls: string[];
  thumbActive: number;
  thumbMax: number;
  prepareImpl: ((local: { url: string; kind: 'preview' | 'original' }) => Promise<PreparedPhoto>) | null;
  prepareCalls: string[];
  predecodeImpl: ((url: string) => Promise<void>) | null;
  predecodeCalls: string[];
  decodeActive: number;
  decodeMax: number;
  accountListeners: Set<(change: { type: string }) => void>;
  windowPrintCalls: number;
}

const harness: Harness = {
  items: new Map(),
  chat: null,
  conversation: null,
  presentationActive: false,
  native: true,
  printCalls: 0,
  printImpl: () => Promise.resolve(),
  localPhotos: new Map(),
  localImpl: null,
  localCalls: [],
  localActive: 0,
  localMax: 0,
  thumbs: new Map(),
  thumbImpl: null,
  thumbCalls: [],
  thumbActive: 0,
  thumbMax: 0,
  prepareImpl: null,
  prepareCalls: [],
  predecodeImpl: null,
  predecodeCalls: [],
  decodeActive: 0,
  decodeMax: 0,
  accountListeners: new Set(),
  windowPrintCalls: 0,
};

(globalThis as unknown as { __exportHarness: Harness }).__exportHarness = harness;
export const h = (): Harness => (globalThis as unknown as { __exportHarness: Harness }).__exportHarness;

const stubs: Record<string, string> = {
  '../lib/platform': dataUrl(
    'export const isTauriRuntime = () => globalThis.__exportHarness.native;',
  ),
  '../lib/tauri/export-pdf': dataUrl(
    'export const exportPdfPrint = () => { const h = globalThis.__exportHarness; h.printCalls += 1; return h.printImpl(); };',
  ),
  '../lib/tauri/export-photo': dataUrl(
    'export const exportPhotoCached = async (chatJid, messageId, mime) => {'
    + ' const h = globalThis.__exportHarness; h.localCalls.push(messageId);'
    + ' h.localActive += 1; h.localMax = Math.max(h.localMax, h.localActive);'
    + ' try { return h.localImpl ? await h.localImpl(chatJid, messageId, mime) : (h.localPhotos.get(messageId) ?? null); }'
    + ' finally { h.localActive -= 1; } };',
  ),
  './account-reset': dataUrl(
    'export const onAccountChange = (listener) => { const h = globalThis.__exportHarness; h.accountListeners.add(listener); return () => h.accountListeners.delete(listener); };',
  ),
  './conversation-bus': dataUrl(
    'export const currentConversation = () => globalThis.__exportHarness.conversation;',
  ),
  './conversation-media': dataUrl(
    'export const loadThumbnail = async (_native, message) => {'
    + ' const h = globalThis.__exportHarness; h.thumbCalls.push(message.id);'
    + ' h.thumbActive += 1; h.thumbMax = Math.max(h.thumbMax, h.thumbActive);'
    + ' try { return h.thumbImpl ? await h.thumbImpl(message) : (h.thumbs.get(message.id) ?? null); }'
    + ' finally { h.thumbActive -= 1; } };'
    + 'export const predecodeImage = async (url) => {'
    + ' const h = globalThis.__exportHarness; h.predecodeCalls.push(url);'
    + ' h.decodeActive += 1; h.decodeMax = Math.max(h.decodeMax, h.decodeActive);'
    + ' try { if (h.predecodeImpl) await h.predecodeImpl(url); } finally { h.decodeActive -= 1; } };',
  ),
  './message-selection.svelte': dataUrl(
    'export const messageSelection = { get items() { return globalThis.__exportHarness.items; }, get chat() { return globalThis.__exportHarness.chat; } };',
  ),
  './presentation-store': dataUrl(
    'export const presentationSnapshot = () => ({ active: globalThis.__exportHarness.presentationActive, error: null, pending: false });',
  ),
  './export-photo': dataUrl(
    'export const prepareLocalPhoto = async (local) => {'
    + ' const h = globalThis.__exportHarness; h.prepareCalls.push(local.kind);'
    + ' if (h.prepareImpl) return h.prepareImpl(local);'
    + ' return { status: "ok", url: local.url }; };',
  ),
  './export-model': MODEL_URL,
  svelte: SVELTE_URL,
  'svelte/internal/client': CLIENT_URL,
};

async function loadStore() {
  const source = readFileSync(resolve(ROOT, 'src/scripts/export-print.svelte.ts'), 'utf8');
  const ts = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
  let js = compileModule(ts, { filename: 'export-print.svelte.js', generate: 'client' }).js.code;
  for (const [from, to] of Object.entries(stubs)) {
    js = js.replaceAll(`'${from}'`, JSON.stringify(to)).replaceAll(`"${from}"`, JSON.stringify(to));
  }
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`) as Promise<{
    EXPORT_FINISH_DELAYS: { grace: number; maxOpen: number; restartGuard: number };
    exportState: {
      readonly phase: 'idle' | 'preparing' | 'printing';
      readonly document: import('../../src/types/export').ExportDocument | null;
      readonly notice: { text: string; error: boolean } | null;
      readonly busy: boolean;
    };
    dismissExportNotice: () => void;
    startExportPdf: (now?: Date) => Promise<void>;
  }>;
}

type Store = Awaited<ReturnType<typeof loadStore>>;

const prior = {
  window: globalThis.window,
  document: globalThis.document,
  raf: globalThis.requestAnimationFrame,
};
type MediaListener = (event: { matches: boolean }) => void;
const mediaListeners = new Set<MediaListener>();
export const fakeMedia = {
  matches: false,
  addEventListener: (_type: string, listener: MediaListener) => { mediaListeners.add(listener); },
  addListener: (listener: MediaListener) => { mediaListeners.add(listener); },
  emit(matches: boolean) {
    fakeMedia.matches = matches;
    for (const listener of [...mediaListeners]) listener({ matches });
  },
};
export const fakeWindow = new EventTarget() as EventTarget & {
  print?: () => void;
  matchMedia?: (query: string) => typeof fakeMedia;
};
fakeWindow.print = () => { h().windowPrintCalls += 1; };
fakeWindow.matchMedia = () => fakeMedia;
export const docEl = {
  dataset: { presentation: 'off', locked: 'false' } as Record<string, string | undefined>,
};
export function installExportGlobals(): void {
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { document: unknown }).document = { documentElement: docEl };
  (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame =
    (cb: FrameRequestCallback) => { cb(0); return 1; };
}
export function restoreExportGlobals(): void {
  (globalThis as unknown as { window: unknown }).window = prior.window;
  (globalThis as unknown as { document: unknown }).document = prior.document;
  (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = prior.raf;
}

installExportGlobals();
const store: Store = await loadStore();
export { store };
const DELAYS = store.EXPORT_FINISH_DELAYS;
export { DELAYS };
const DEFAULT_DELAYS = { ...DELAYS };
export { DEFAULT_DELAYS };

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

export const sleep = (ms: number): Promise<void> => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
export async function waitFor(check: () => boolean, label = 'condición'): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await sleep(2);
  }
  throw new Error(`No se cumplió ${label}`);
}

export function msg(id: string, timestamp: number, extra: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'familia@g.us',
    sender_jid: 'ana@s.whatsapp.net',
    sender_name: 'Ana Pérez',
    from_me: false,
    timestamp,
    kind: 'text',
    text: null,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: 'read',
    edited: false,
    starred: false,
    ...extra,
  };
}

export const photoMsg = (id: string, timestamp = 300): Message => msg(id, timestamp, {
  kind: 'image',
  caption: `Pie ${id}`,
  media: { mime: 'image/jpeg', size: 1000, duration_s: 0, file_name: `${id}.jpg`, has_thumb: true },
});

export function select(messages: Message[], chat = 'familia@g.us', name = 'Familia Ejemplo'): void {
  h().items = new Map(messages.map((message) => [message.id, message]));
  h().chat = chat;
  h().conversation = { jid: chat, name, kind: 'group' };
}

export function resetBetween(): void {
  fakeWindow.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  fakeMedia.emit(false);
  docEl.dataset.presentation = 'off';
  docEl.dataset.locked = 'false';
  h().items = new Map();
  h().chat = null;
  h().conversation = null;
  h().presentationActive = false;
  h().native = true;
  h().printCalls = 0;
  h().printImpl = () => Promise.resolve();
  h().localPhotos = new Map();
  h().localImpl = null;
  h().localCalls = [];
  h().localActive = 0;
  h().localMax = 0;
  h().thumbs = new Map();
  h().thumbImpl = null;
  h().thumbCalls = [];
  h().thumbActive = 0;
  h().thumbMax = 0;
  h().prepareImpl = null;
  h().prepareCalls = [];
  h().predecodeImpl = null;
  h().predecodeCalls = [];
  h().decodeActive = 0;
  h().decodeMax = 0;
  h().windowPrintCalls = 0;
  DELAYS.grace = 18;
  DELAYS.maxOpen = 2000;
  DELAYS.restartGuard = 10;
}

