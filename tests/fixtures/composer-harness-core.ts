import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
export const SVELTE_CLIENT = url('node_modules/svelte/src/index-client.js');
export const CLIENT = url('node_modules/svelte/src/internal/client/index.js');

export function dataUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

export function compiledUrl(source: string, filename: string, replacements: Record<string, string> = {}): string {
  const ts = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
  let js = compileModule(ts, { filename, generate: 'client' }).js.code;
  for (const [from, to] of Object.entries(replacements)) {
    js = js.replaceAll(`'${from}'`, JSON.stringify(to)).replaceAll(`"${from}"`, JSON.stringify(to));
  }
  return dataUrl(js);
}

export interface ReactiveBox<T> {
  value: T;
}

export interface HarnessRuntime {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
  box<T>(initial: T): ReactiveBox<T>;
}

let runtimePromise: Promise<HarnessRuntime> | null = null;

export function loadHarnessRuntime(): Promise<HarnessRuntime> {
  runtimePromise ??= import(compiledUrl(
    `export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';
export function box(initial) {
  let value = $state(initial);
  return { get value() { return value; }, set value(next) { value = next; } };
}`,
    'composer-harness.svelte.js',
    { 'svelte/internal/client': CLIENT },
  )) as Promise<HarnessRuntime>;
  return runtimePromise;
}

const compiledUrls = new Map<string, string>();

export function moduleUrl(
  relativePath: string,
  filename: string,
  replacements: Record<string, string> = {},
): string {
  const key = `${relativePath}|${JSON.stringify(replacements)}`;
  let url = compiledUrls.get(key);
  if (!url) {
    url = compiledUrl(
      readFileSync(resolve(ROOT, relativePath), 'utf8'),
      filename,
      replacements,
    );
    compiledUrls.set(key, url);
  }
  return url;
}

export interface ComposerHarness {
  mentionCalls: [string, unknown][];
  mentionOptions: Record<string, any> | null;
  mention: Record<string, any> | null;
  mentionOpen: boolean;
  mentionKey: ((event: KeyboardEvent) => boolean) | null;
  mentionOutgoing: ((text: string) => { text: string; mentions?: string[] }) | null;
  typingCalls: [string, unknown][];
  typingNotify: ((value: boolean) => void) | null;
  typing: { update(value: string): void; stop(): void } | null;
  pasteCalls: { event: ClipboardEvent; editing: boolean; voiceActive: boolean }[];
  pasteBehavior: ((event: ClipboardEvent, options: Record<string, any>) => void) | null;
  focusWatches: { area: () => unknown; voice: () => boolean }[];
  focusCleaned: number;
}

export function resetComposerHarness(): ComposerHarness {
  const harness: ComposerHarness = {
    mentionCalls: [],
    mentionOptions: null,
    mention: null,
    mentionOpen: false,
    mentionKey: null,
    mentionOutgoing: null,
    typingCalls: [],
    typingNotify: null,
    typing: null,
    pasteCalls: [],
    pasteBehavior: null,
    focusWatches: [],
    focusCleaned: 0,
  };
  (globalThis as unknown as { __composerHarness: ComposerHarness }).__composerHarness = harness;
  return harness;
}
