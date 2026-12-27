/**
 * Carreras del controlador real compilado con svelte/compiler: respuestas
 * tardías de la primera página o de `around` tras cambiar de chat o pedir otro
 * salto, y `retryFirstPage` (guardia si ya carga y reintento tras fallo).
 */
import { strict as assert } from 'node:assert';
import type { MessagesListResult } from '../../src/types/wa';
import {
  count, hooks, mountController, page, resetEnvironment, resetLog, wait,
} from './conversation-controller-harness';

const a = { jid: 'a', name: 'A', kind: 'direct' as const };
const b = { jid: 'b', name: 'B', kind: 'direct' as const };

await (async () => {
  resetEnvironment();
  const mounted = mountController(true);
  const { controller } = mounted;
  const pending = new Map<string, (result: MessagesListResult) => void>();
  hooks.listImpl = (jid) => new Promise<MessagesListResult>((resolve) => { pending.set(jid, resolve); });
  controller.openSelection(a);
  await wait();
  assert.equal(controller.loadingFirst, true);
  controller.openSelection(b);
  await wait();
  assert.equal(controller.chat?.jid, 'b');
  assert.equal(controller.loadingFirst, true);

  pending.get('b')!({ messages: [page('b-page', 'b')], next_before: 'b-next', pinned: null });
  await wait();
  assert.equal(controller.loadingFirst, false);
  assert.deepEqual(controller.messages.map((message) => message.id), ['b-page']);
  assert.equal(controller.nextBefore, 'b-next');

  // La respuesta tardía de A no toca la conversación actual B.
  pending.get('a')!({ messages: [page('a-late', 'a')], next_before: 'a-next', pinned: null });
  await wait();
  assert.equal(controller.chat?.jid, 'b');
  assert.deepEqual(controller.messages.map((message) => message.id), ['b-page']);
  assert.equal(controller.nextBefore, 'b-next');
  assert.equal(controller.loadingFirst, false);
  assert.equal(controller.loadError, false);
  assert.equal(controller.historical, false);
  mounted.dispose();
  console.log('ok primera pagina tardia');
})();

await (async () => {
  resetEnvironment();
  const mounted = mountController(true);
  const { controller } = mounted;
  let attempts = 0;
  let failing = true;
  hooks.listImpl = async () => {
    attempts += 1;
    if (failing) throw new Error('sin sidecar');
    return { messages: [page('recuperada', 'a')], next_before: null, pinned: null };
  };
  controller.openSelection(a);
  await wait();
  assert.equal(controller.loadingFirst, true);
  const beforeRetry = attempts;
  controller.retryFirstPage();
  assert.equal(attempts, beforeRetry, 'retryFirstPage no duplica si ya está cargando');
  const started = Date.now();
  while (!controller.loadError && Date.now() - started < 2000) await wait(25);
  assert.equal(controller.loadError, true);
  assert.equal(controller.loadingFirst, false);
  assert.equal(attempts, 4);
  assert.equal(count('wa:markRead'), 0);

  failing = false;
  resetLog();
  controller.retryFirstPage();
  assert.equal(controller.loadError, false);
  assert.equal(controller.loadingFirst, true);
  await wait();
  assert.equal(controller.loadingFirst, false);
  assert.equal(controller.loadError, false);
  assert.deepEqual(controller.messages.map((message) => message.id), ['recuperada']);
  assert.equal(count('wa:markRead'), 1);
  mounted.dispose();
  console.log('ok retryFirstPage');
})();

await (async () => {
  resetEnvironment();
  const mounted = mountController(true);
  const { controller } = mounted;
  controller.openSelection(a);
  await wait();
  const aroundPending = new Map<string, (result: MessagesListResult) => void>();
  hooks.aroundImpl = (_jid, id) => new Promise<MessagesListResult>((resolve) => { aroundPending.set(id, resolve); });
  const stale = controller.around('old-a');
  await wait();
  controller.openSelection(b);
  await wait();
  aroundPending.get('old-a')!({ messages: [page('around-a', 'a')], next_before: 'older', pinned: null });
  await wait();
  assert.equal(await stale, false);
  assert.equal(controller.chat?.jid, 'b');
  assert.deepEqual(controller.messages.map((message) => message.id), ['m-b']);
  assert.equal(controller.historical, false);
  mounted.dispose();
  console.log('ok around tardio tras cambiar de chat');
})();

await (async () => {
  resetEnvironment();
  const mounted = mountController(true);
  const { controller } = mounted;
  controller.openSelection(a);
  await wait();
  const aroundPending = new Map<string, (result: MessagesListResult) => void>();
  hooks.aroundImpl = (_jid, id) => new Promise<MessagesListResult>((resolve) => { aroundPending.set(id, resolve); });
  const first = controller.around('one');
  await wait();
  const second = controller.around('two');
  await wait();
  aroundPending.get('two')!({ messages: [page('around-two', 'a')], next_before: 'n2', pinned: null });
  await wait();
  assert.equal(await second, true);
  assert.equal(controller.historical, true);
  assert.deepEqual(controller.messages.map((message) => message.id), ['around-two']);
  assert.equal(controller.nextBefore, 'n2');

  aroundPending.get('one')!({ messages: [page('around-one', 'a')], next_before: 'n1', pinned: null });
  await wait();
  assert.equal(await first, false);
  assert.equal(controller.historical, true);
  assert.deepEqual(controller.messages.map((message) => message.id), ['around-two']);
  assert.equal(controller.nextBefore, 'n2');
  mounted.dispose();
  console.log('ok carrera de around');
})();

console.log('controller races passed');
