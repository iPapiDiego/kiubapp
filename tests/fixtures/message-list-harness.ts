import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import type { ConversationRow } from '../../src/scripts/conversation-rows';
import type { OlderPhase } from '../../src/scripts/conversation-older';
import type { TextScale } from '../../src/scripts/text-scale';
import type { ScrollAnchor } from '../../src/scripts/conversation-logic';
import type { Message } from '../../src/types/wa';
import { layoutRows } from '../../src/scripts/message-list-window';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const scriptUrl = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const CLIENT_URL = scriptUrl('node_modules/svelte/src/internal/client/index.js');
const SVELTE_CLIENT_URL = scriptUrl('node_modules/svelte/src/index-client.js');
const REACTIVITY_URL = scriptUrl('node_modules/svelte/src/reactivity/index-client.js');

function compiledUrl(source: string, filename: string, replace: Record<string, string>): string {
  const ts = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
  let js = compileModule(ts, { filename, generate: 'client' }).js.code;
  for (const [from, to] of Object.entries(replace)) {
    js = js.replaceAll(`'${from}'`, JSON.stringify(to)).replaceAll(`"${from}"`, JSON.stringify(to));
  }
  return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`;
}

export interface ReactiveBox<T> {
  value: T;
}

export interface HarnessRuntime {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
  box<T>(initial: T): ReactiveBox<T>;
}

export interface ScrollOptions {
  getChatJid: () => string;
  getScroller: () => HTMLDivElement | null;
  getRows: () => readonly ConversationRow[];
  getHeights: () => readonly number[];
  getLayout: () => { out: number[]; total: number };
  loadingOlder: () => boolean;
  hasMore: () => boolean;
  olderPhase: () => OlderPhase;
  onloadolder: () => void;
  onaround: (id: string) => Promise<boolean>;
  textScale: () => TextScale;
}

export interface ScrollController {
  scrollTop: number;
  readonly atBottom: boolean;
  readonly positioned: boolean;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly overscan: number;
  readonly measured: Map<string, number>;
  readonly initialised: boolean;
  anchor: ScrollAnchor | null;
  readonly notice: string;
  readonly highlightKey: string | null;
  onScroll: () => void;
  measure: (node: HTMLElement, key: string) => { update(next: string): void; destroy(): void };
  jumpToMessage(id: string): Promise<void>;
  scrollToBottom(): void;
  startEffects(): void;
  expandOverscanSoon(): () => void;
  dispose(): void;
}

export interface Runtime {
  scroll: { createMessageListScroll(options: ScrollOptions): ScrollController };
  harness: HarnessRuntime;
}

let runtimePromise: Promise<Runtime> | null = null;

export function loadRuntime(): Promise<Runtime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const harness = await import(compiledUrl(
        `export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';
export function box(initial) {
  let value = $state(initial);
  return { get value() { return value; }, set value(next) { value = next; } };
}`,
        'message-list-harness.svelte.js',
        { 'svelte/internal/client': CLIENT_URL },
      )) as HarnessRuntime;
      const feedbackUrl = compiledUrl(
        read('src/scripts/conversation-jump-feedback.svelte.ts'),
        'conversation-jump-feedback.svelte.js',
        {
          'svelte/internal/client': CLIENT_URL,
          'svelte': SVELTE_CLIENT_URL,
          './conversation-jump': scriptUrl('src/scripts/conversation-jump.ts'),
        },
      );
      const scrollModule = await import(compiledUrl(
        read('src/scripts/message-list-scroll.svelte.ts'),
        'message-list-scroll.svelte.js',
        {
          'svelte/internal/client': CLIENT_URL,
          'svelte': SVELTE_CLIENT_URL,
          'svelte/reactivity': REACTIVITY_URL,
          './smooth-wheel': scriptUrl('src/scripts/smooth-wheel.ts'),
          './linux-lite': scriptUrl('src/scripts/linux-lite.ts'),
          './conversation-row-sizes': scriptUrl('src/scripts/conversation-row-sizes.ts'),
          './conversation-heights': scriptUrl('src/scripts/conversation-heights.ts'),
          './group-authors': scriptUrl('src/scripts/group-authors.ts'),
          './conversation-jump': scriptUrl('src/scripts/conversation-jump.ts'),
          './conversation-jump-feedback.svelte': feedbackUrl,
          './conversation-logic': scriptUrl('src/scripts/conversation-logic.ts'),
          './conversation-older': scriptUrl('src/scripts/conversation-older.ts'),
          './text-scale': scriptUrl('src/scripts/text-scale.ts'),
          './message-list-window': scriptUrl('src/scripts/message-list-window.ts'),
        },
      )) as Runtime['scroll'];
      return { scroll: scrollModule, harness };
    })();
  }
  return runtimePromise;
}

const restores: Array<() => void> = [];
const cleanups: Array<() => void> = [];

export function stubGlobal(name: string, value: unknown): void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  restores.push(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  });
}

/** Restaura globals y limpia controladores montados tras cada prueba. */
export function resetMessageListTest(): void {
  while (cleanups.length) cleanups.pop()!();
  while (restores.length) restores.pop()!();
}

function message(id: string): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 1,
    kind: 'text',
    text: id,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
  };
}

export function messageRow(id: string, author?: 'first' | 'next'): ConversationRow {
  return {
    key: id,
    kind: 'message',
    message: message(id),
    ...(author ? { author } : {}),
  };
}

export interface FakeScroller extends HTMLDivElement {
  scrollHeight: number;
  clientHeight: number;
  clientWidth: number;
  scrollTop: number;
  querySelector: (selector: string) => Element | null;
}

export function fakeScroller(init: Partial<Pick<FakeScroller, 'scrollHeight' | 'clientHeight' | 'clientWidth' | 'scrollTop'>> = {}): FakeScroller {
  return {
    scrollHeight: 1000,
    clientHeight: 400,
    clientWidth: 720,
    scrollTop: 0,
    querySelector: () => null,
    ...init,
  } as unknown as FakeScroller;
}

export function frameEnvironment() {
  const frames: Array<{ id: number; callback: FrameRequestCallback; cancelled: boolean }> = [];
  let nextId = 1;
  stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextId += 1;
    frames.push({ id, callback, cancelled: false });
    return id;
  });
  stubGlobal('cancelAnimationFrame', (id: number) => {
    const frame = frames.find((item) => item.id === id);
    if (frame) frame.cancelled = true;
  });
  const observers: FakeResizeObserver[] = [];
  class FakeResizeObserver {
    readonly callback: ResizeObserverCallback;
    readonly observed: Element[] = [];
    disconnected = false;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(target: Element): void { this.observed.push(target); }
    unobserve(): void {}
    disconnect(): void { this.disconnected = true; }
    trigger(): void { this.callback([], this as unknown as ResizeObserver); }
  }
  stubGlobal('ResizeObserver', FakeResizeObserver);
  return {
    frames,
    observers,
    runFrames(): void {
      const pending = frames.splice(0);
      for (const frame of pending) if (!frame.cancelled) frame.callback(0);
    },
  };
}

export interface ScrollState {
  jid: string;
  scroller: FakeScroller | null;
  rows: ConversationRow[];
  heights: number[];
  layout: { out: number[]; total: number };
  loadingOlder: boolean;
  loadingOlderSignal?: ReactiveBox<boolean>;
  hasMore: boolean;
  olderPhase: OlderPhase;
  onloadolderCalls: number;
  onaround: (id: string) => Promise<boolean>;
  textScale: TextScale;
}

function scrollState(overrides: Partial<ScrollState> = {}): ScrollState {
  return {
    jid: 'chat@s.whatsapp.net',
    scroller: null,
    rows: [],
    heights: [],
    layout: { out: [], total: 0 },
    loadingOlder: false,
    hasMore: false,
    olderPhase: 'idle',
    onloadolderCalls: 0,
    onaround: async () => false,
    textScale: 'normal',
    ...overrides,
  };
}

function scrollOptions(state: ScrollState): ScrollOptions {
  return {
    getChatJid: () => state.jid,
    getScroller: () => state.scroller as HTMLDivElement | null,
    getRows: () => state.rows,
    getHeights: () => state.heights,
    getLayout: () => state.layout,
    loadingOlder: () => state.loadingOlderSignal?.value ?? state.loadingOlder,
    hasMore: () => state.hasMore,
    olderPhase: () => state.olderPhase,
    onloadolder: () => { state.onloadolderCalls += 1; },
    onaround: (id) => state.onaround(id),
    textScale: () => state.textScale,
  };
}

export async function mountController(state: ScrollState, withEffects = true) {
  const runtime = await loadRuntime();
  let scroll!: ScrollController;
  let rootStop!: () => void;
  let stopped = false;
  rootStop = runtime.harness.effectRoot(() => {
    scroll = runtime.scroll.createMessageListScroll(scrollOptions(state));
    if (withEffects) scroll.startEffects();
  });
  runtime.harness.flushSync();
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    rootStop();
  };
  cleanups.push(() => {
    scroll?.dispose();
    stop();
  });
  return { scroll, stop, flush: () => runtime.harness.flushSync() };
}

export function rowsWithHeights(rows: ConversationRow[], heights = rows.map(() => 100)): ScrollState {
  return scrollState({
    rows,
    heights,
    layout: layoutRows(heights),
    scroller: fakeScroller(),
  });
}

