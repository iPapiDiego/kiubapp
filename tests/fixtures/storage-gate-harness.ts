import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import type { StorageGateView } from '../../src/scripts/storage-gate';
import type { WaStorageState } from '../../src/types/wa-storage';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const SVELTE_CLIENT = url('node_modules/svelte/src/index-client.js');
const CLIENT = url('node_modules/svelte/src/internal/client/index.js');

function dataUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

function compiledUrl(
  source: string,
  filename: string,
  replacements: Record<string, string> = {},
): string {
  const ts = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
  let js = compileModule(ts, { filename, generate: 'client' }).js.code;
  for (const [from, to] of Object.entries(replacements)) {
    js = js.replaceAll(`'${from}'`, JSON.stringify(to)).replaceAll(`"${from}"`, JSON.stringify(to));
  }
  return dataUrl(js);
}

const LOGIC_URL = compiledUrl(
  readFileSync(resolve(ROOT, 'src/scripts/storage-gate.ts'), 'utf8'),
  'storage-gate.js',
);

const STORAGE_STUB = dataUrl(`
export function waStorageStatus() {
  const h = globalThis.__storageGateHarness;
  h.statusCalls += 1;
  return h.statusImpl();
}
export function waStorageRetry() {
  const h = globalThis.__storageGateHarness;
  h.retryCalls += 1;
  return h.retryImpl();
}
export function waStorageStartOver() {
  const h = globalThis.__storageGateHarness;
  h.startOverCalls += 1;
  return h.startOverImpl();
}
export function onWaStorage(handler) {
  const h = globalThis.__storageGateHarness;
  h.listenCalls += 1;
  h.handlers.add(handler);
  const unlisten = () => {
    h.handlers.delete(handler);
    h.unlistenCalls += 1;
  };
  return h.listenImpl(handler, unlisten);
}`);
const CARD_STUB = dataUrl('export default function StorageGateCard() {}');

export interface StorageGateHarness {
  statusCalls: number;
  retryCalls: number;
  startOverCalls: number;
  listenCalls: number;
  unlistenCalls: number;
  handlers: Set<(state: WaStorageState) => void>;
  statusImpl: () => Promise<WaStorageState>;
  retryImpl: () => Promise<void>;
  startOverImpl: () => Promise<void>;
  listenImpl: (
    handler: (state: WaStorageState) => void,
    unlisten: () => void,
  ) => Promise<() => void>;
  emit(state: WaStorageState): void;
}

export function resetStorageGateHarness(): StorageGateHarness {
  const harness: StorageGateHarness = {
    statusCalls: 0,
    retryCalls: 0,
    startOverCalls: 0,
    listenCalls: 0,
    unlistenCalls: 0,
    handlers: new Set(),
    statusImpl: () => Promise.resolve({ phase: 'ready' }),
    retryImpl: () => Promise.resolve(),
    startOverImpl: () => Promise.resolve(),
    listenImpl: (_handler, unlisten) => Promise.resolve(unlisten),
    emit(state: WaStorageState) {
      for (const handler of [...harness.handlers]) handler(state);
    },
  };
  (globalThis as unknown as { __storageGateHarness: StorageGateHarness }).__storageGateHarness =
    harness;
  return harness;
}

export interface FakeGateElement {
  hidden: boolean;
  inert: boolean;
  isConnected: boolean;
  focusCalls: number;
  focus(): void;
}

export class FakeGateWindow {
  listeners = new Map<string, Set<EventListener>>();
  addCount = 0;
  removeCount = 0;

  addEventListener(type: string, listener: EventListener): void {
    this.addCount += 1;
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.removeCount += 1;
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) listener(event);
    return true;
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

export class FakeTimers {
  now = 1_000_000;
  private nextId = 1;
  readonly timers = new Map<number, { at: number; run: () => void }>();
  private priorSet: typeof setTimeout | undefined;
  private priorClear: typeof clearTimeout | undefined;

  install(): void {
    this.priorSet = globalThis.setTimeout;
    this.priorClear = globalThis.clearTimeout;
    const scope = globalThis as unknown as Record<string, unknown>;
    scope.setTimeout = (run: () => void, ms = 0): number => {
      const id = this.nextId++;
      this.timers.set(id, { at: this.now + Math.max(0, ms), run });
      return id;
    };
    scope.clearTimeout = (id: number): void => {
      this.timers.delete(id);
    };
  }

  restore(): void {
    const scope = globalThis as unknown as Record<string, unknown>;
    if (this.priorSet) scope.setTimeout = this.priorSet;
    if (this.priorClear) scope.clearTimeout = this.priorClear;
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (let guard = 0; guard < 200; guard++) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next;
      this.timers.delete(id);
      this.now = timer.at;
      timer.run();
    }
    this.now = target;
  }

  pending(): number {
    return this.timers.size;
  }
}

export interface FakeStorageGateDom {
  window: FakeGateWindow;
  document: {
    documentElement: { dataset: { locked?: string } };
    body: FakeGateElement;
    activeElement: FakeGateElement | null;
    getElementById(id: string): FakeGateElement | null;
  };
  lockScreen: FakeGateElement;
  keyring: FakeGateElement;
  appShell: FakeGateElement;
  previous: FakeGateElement;
  retryButton: FakeGateElement;
  /** Fija el bloqueo como lo hace shell.ts y avisa con shell-lock-changed. */
  setLocked(locked: boolean, keyringAlert?: boolean): void;
  restore(): void;
}

function fakeElement(focus: () => void): FakeGateElement {
  return {
    hidden: false,
    inert: false,
    isConnected: true,
    focusCalls: 0,
    focus,
  };
}

export function installFakeStorageGateDom(): FakeStorageGateDom {
  const window = new FakeGateWindow();
  let activeElement: FakeGateElement | null = null;
  const body = fakeElement(() => {});
  const focusElement = (element: FakeGateElement): void => {
    element.focusCalls += 1;
    activeElement = element;
  };
  const lockScreen = fakeElement(() => {});
  const keyring = fakeElement(() => {});
  const appShell = fakeElement(() => {});
  const previous = fakeElement(() => focusElement(previous));
  const retryButton = fakeElement(() => focusElement(retryButton));
  lockScreen.hidden = true;
  keyring.hidden = true;
  appShell.inert = false;
  activeElement = body;
  const ids = new Map<string, FakeGateElement>([
    ['lock-screen', lockScreen],
    ['lock-keyring-error', keyring],
    ['app-shell', appShell],
  ]);
  const document = {
    documentElement: { dataset: { locked: 'false' } as { locked?: string } },
    body,
    get activeElement() {
      return activeElement;
    },
    set activeElement(value: FakeGateElement | null) {
      activeElement = value;
    },
    getElementById: (id: string) => ids.get(id) ?? null,
  };
  const dom: FakeStorageGateDom = {
    window,
    document,
    lockScreen,
    keyring,
    appShell,
    previous,
    retryButton,
    setLocked(locked: boolean, keyringAlert = false) {
      document.documentElement.dataset.locked = String(locked);
      lockScreen.hidden = !locked;
      keyring.hidden = !keyringAlert;
      if (locked) appShell.inert = true;
      window.dispatchEvent(new Event('shell-lock-changed'));
    },
    restore() {
      if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
      else delete (globalThis as Record<string, unknown>).window;
      if (priorDocument) Object.defineProperty(globalThis, 'document', priorDocument);
      else delete (globalThis as Record<string, unknown>).document;
    },
  };
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'window', {
    value: window,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
    writable: true,
  });
  return dom;
}

export interface StorageGateApi {
  readonly view: StorageGateView;
  readonly state: WaStorageState;
  readonly locked: boolean;
  readonly lockKeyringAlert: boolean;
  readonly retrying: boolean;
  readonly startingOver: boolean;
  readonly actionError: '' | 'retry' | 'start_over';
  readonly notice: string;
  readonly message: string;
  handleRetry(): Promise<void>;
  handleStartOver(): Promise<void>;
  readLockState(): void;
}

export interface MountedStorageGate {
  read(): StorageGateApi;
  history(): string[];
  flush(): void;
  stop(): void;
}

export type StorageGateMount = (refs?: {
  retryButton?: FakeGateElement | null;
}) => MountedStorageGate;

const EXPOSE = `({
  get view() { return view; },
  get state() { return storage; },
  get locked() { return locked; },
  get lockKeyringAlert() { return lockKeyringAlert; },
  get retrying() { return retrying; },
  get startingOver() { return startingOver; },
  get actionError() { return actionError; },
  get notice() { return notice; },
  get message() { return message; },
  handleRetry, handleStartOver, readLockState,
})`;

const scriptSource = (): string => {
  const source = readFileSync(
    resolve(ROOT, 'src/components/whatsapp/StorageGate.svelte'),
    'utf8',
  );
  return source.match(/<script lang="ts">([\s\S]*?)<\/script>/)![1]!;
};

let mountPromise: Promise<StorageGateMount> | null = null;

export function loadStorageGateMount(): Promise<StorageGateMount> {
  mountPromise ??= (async () => {
    const targets: Record<string, string> = {
      'svelte': SVELTE_CLIENT,
      './StorageGateCard.svelte': CARD_STUB,
      '../../lib/tauri/wa-storage': STORAGE_STUB,
      '../../scripts/storage-gate': LOGIC_URL,
    };
    const imports: string[] = [];
    let script = scriptSource();
    script = script.replace(
      /^\s*import\s+(type\s+)?([\s\S]*?)\s+from\s+'([^']+)';/gm,
      (_all, type: string | undefined, names: string, from: string) => {
        if (type) return '';
        if (from === 'svelte') return '';
        const target = targets[from];
        if (!target) throw new Error(`Import no mapeado en el arnés de StorageGate: ${from}`);
        imports.push(`import ${names} from ${JSON.stringify(target)};`);
        return '';
      },
    );
    script = script.replace(
      /let retryButton = \$state<HTMLButtonElement \| null>\(null\);/,
      'let retryButton = $state.raw<HTMLButtonElement | null>(__refs.retryButton ?? null);',
    );
    const module = `
${imports.join('\n')}
import { tick, untrack, flushSync } from ${JSON.stringify(SVELTE_CLIENT)};
const onMount = (fn) => { $effect(() => { const cleanup = untrack(fn); return typeof cleanup === 'function' ? cleanup : undefined; }); };
const onDestroy = (fn) => { $effect(() => () => { fn(); }); };
export function mount(__refs = {}) {
  let __read;
  const __history = [];
  let __last = '';
  const stop = $effect.root(() => {
${script}
    $effect(() => {
      const key = (view.visible ? view.kind : 'hidden') + ':' + (view.code ?? '') +
        ':' + (view.retrying ? 'retry' : '') + (view.startingOver ? 'startover' : '');
      if (key !== __last) { __last = key; __history.push(key); }
    });
    __read = () => ${EXPOSE};
  });
  flushSync();
  return {
    read() { flushSync(); return __read(); },
    history() { flushSync(); return [...__history]; },
    flush() { flushSync(); },
    stop() { stop(); flushSync(); },
  };
}`;
    const loaded = await import(compiledUrl(module, 'storage-gate-harness.svelte.js'));
    return loaded.mount as StorageGateMount;
  })();
  return mountPromise;
}

/** Deja correr promesas y efectos pendientes sin esperar tiempo real. */
export async function settleStorageGate(mounted: MountedStorageGate | null): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  mounted?.flush();
  for (let i = 0; i < 30; i++) await Promise.resolve();
  mounted?.flush();
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason?: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
