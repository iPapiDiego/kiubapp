/** Paso 4: primera página, anteriores y salto en curso al intercambiar paneles. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  count, hooks, page, resetEnvironment, resetLog, wait,
} from '../conversation-controller-harness';
import type { Message, MessagesListResult } from '../../../src/types/wa';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const CLIENT_URL = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(`
export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';
`, { filename: 'step4-runtime.svelte.js', generate: 'client' }).js.code
  .replaceAll("'svelte/internal/client'", JSON.stringify(CLIENT_URL))
  .replaceAll('"svelte/internal/client"', JSON.stringify(CLIENT_URL));
const runtime = await import(`data:text/javascript;base64,${Buffer.from(runtimeJs).toString('base64')}`) as {
  flushSync(): void;
  effectRoot(fn: () => void): () => void;
};
const { createConversationController } = await import('../../../src/scripts/conversation-controller.svelte');
const bus = await import('../../../src/scripts/conversation-bus');

type Controller = ReturnType<typeof createConversationController>;
const chat = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });
const stops: (() => void)[] = [];

function mountSide(side: 'left' | 'right'): Controller {
  let controller!: Controller;
  const stopRoot = runtime.effectRoot(() => {
    controller = createConversationController(true, side);
  });
  runtime.flushSync();
  const stopStart = controller.start();
  runtime.flushSync();
  let stopped = false;
  stops.push(() => {
    if (stopped) return;
    stopped = true;
    stopStart();
    stopRoot();
    runtime.flushSync();
  });
  return controller;
}

async function openSplit() {
  const left = mountSide('left');
  bus.selectConversation(chat('a'));
  await wait();
  const right = mountSide('right');
  bus.openBeside(chat('b'));
  await wait();
  return { left, right };
}

function mediaReset(): void {
  hooks.listImpl = null;
  hooks.aroundImpl = null;
  hooks.olderImpl = null;
}
beforeEach(() => { mediaReset(); resetEnvironment(); });
afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop();
  bus.resetConversationPanels(false);
  bus.activatePanel('left');
  mediaReset();
  resetEnvironment();
});

interface Pending<T> { promise: Promise<T>; resolve(value: T): void }
function deferred<T>(): Pending<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const result = (messages: Message[], next: string | null = null): MessagesListResult =>
  ({ messages, next_before: next, pinned: null });

describe('3e-4 · swapPanels durante una carga', () => {
  test('primera página: los dos chats pintan y solo marca leído el activo tras el cambio', async () => {
    const pages = new Map<string, Pending<MessagesListResult>>();
    hooks.listImpl = (jid) => {
      const gate = deferred<MessagesListResult>();
      pages.set(jid, gate);
      return gate.promise;
    };
    const { left, right } = await openSplit();
    expect(left.loadingFirst).toBe(true);
    expect(right.loadingFirst).toBe(true);
    bus.swapPanels();
    await wait();
    expect([left.chat?.jid, right.chat?.jid]).toEqual(['b', 'a']);
    resetLog();
    pages.get('a')!.resolve(result([page('pa', 'a')]));
    pages.get('b')!.resolve(result([page('pb', 'b')]));
    await wait(20);
    expect(left.loadingFirst).toBe(false);
    expect(right.loadingFirst).toBe(false);
    expect(left.painted).toBe(true);
    expect(right.painted).toBe(true);
    expect(left.messages.map((m) => m.id)).toEqual(['pb']);
    expect(right.messages.map((m) => m.id)).toEqual(['pa']);
    // Tras intercambiar, el activo es el izquierdo (b).
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(1);
    expect(count('wa:markRead', (jid) => jid === 'a')).toBe(0);
    // «a» quedó pendiente de lectura en el panel inactivo; al activarlo se marca una vez.
    bus.activatePanel('right');
    await wait(20);
    expect(count('wa:markRead', (jid) => jid === 'a')).toBe(1);
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(1);
  });

  test('anteriores (locales) siguen su chat tras el intercambio', async () => {
    const older = deferred<MessagesListResult>();
    hooks.listImpl = (jid, before) => {
      if (before !== null) return older.promise;
      return Promise.resolve(result([page(`m-${jid}`, jid, { timestamp: 10 })], 'before-a'));
    };
    const { left, right } = await openSplit();
    await wait(10);
    expect(left.nextBefore).toBe('before-a');
    void left.loadOlder();
    await wait(10);
    expect(left.loadingOlder).toBe(true);
    bus.swapPanels();
    await wait();
    expect(right.chat?.jid).toBe('a');
    expect(right.loadingOlder).toBe(true);
    older.resolve(result([page('viejo-a', 'a', { timestamp: 1 })], 'before-0'));
    await wait(20);
    expect(right.loadingOlder).toBe(false);
    expect(right.messages.map((m) => m.id)).toEqual(['viejo-a', 'm-a']);
    expect(right.nextBefore).toBe('before-0');
    expect(left.messages.every((m) => m.chat_jid === 'b')).toBe(true);
  });

  test('anteriores (teléfono) siguen su chat tras el intercambio', async () => {
    const older = deferred<{ status: 'ok'; messages: Message[]; next_before: string | null }>();
    hooks.listImpl = (jid, before) => Promise.resolve(before === null
      ? result([page(`m-${jid}`, jid, { timestamp: 10 })], null)
      : result([]));
    hooks.olderImpl = () => older.promise;
    const { left, right } = await openSplit();
    await wait(10);
    void left.loadOlder();
    await wait(10);
    expect(left.olderPhase).toBe('requesting');
    bus.swapPanels();
    await wait();
    expect(right.olderPhase).toBe('requesting');
    older.resolve({
      status: 'ok', messages: [page('mas-viejo', 'a', { timestamp: 1 })], next_before: 'mas',
    });
    await wait(20);
    expect(right.olderPhase).toBe('idle');
    expect(right.messages.map((m) => m.id)).toEqual(['mas-viejo', 'm-a']);
    expect(right.nextBefore).toBe('mas');
    expect(left.messages.every((m) => m.chat_jid === 'b')).toBe(true);
  });

  test('salto (around) en curso termina en su chat', async () => {
    const around = deferred<MessagesListResult>();
    hooks.listImpl = (jid, before) => Promise.resolve(before === null
      ? result([page(`m-${jid}`, jid)])
      : result([]));
    hooks.aroundImpl = () => around.promise;
    const { left, right } = await openSplit();
    await wait(10);
    const jump = left.around('lejano');
    await wait(5);
    bus.swapPanels();
    await wait();
    around.resolve(result([page('lejano', 'a')], 'antes'));
    expect(await jump).toBe(true);
    await wait(10);
    expect(right.chat?.jid).toBe('a');
    expect(right.messages.map((m) => m.id)).toEqual(['lejano']);
    expect(right.nextBefore).toBe('antes');
    expect(right.historical).toBe(true);
    expect(left.messages.every((m) => m.chat_jid === 'b')).toBe(true);
  });
});
