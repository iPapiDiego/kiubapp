/**
 * Controlador real (compilado con svelte/compiler) dentro de `$effect.root` con
 * `flushSync`: interfaz pública, cambio de chat, borradores, conexión, leído con
 * foco, bloqueo, cambio de cuenta, modo demo y limpieza al destruir.
 */
import { strict as assert } from 'node:assert';
import {
  calls, count, documentTarget, flushSync, has, hooks, indexOf, mountController, page,
  resetEnvironment, resetLog, setAppState, setFocused, setVisibility, wait, windowTarget,
} from './conversation-controller-harness';

const { uploads } = await import('../../src/scripts/conversation-media-actions.ts');
const { setPrivateReply } = await import('../../src/scripts/private-reply.ts');
const { selectConversation } = await import('../../src/scripts/conversation-bus.ts');

const a = { jid: 'a', name: 'A', kind: 'direct' as const };
const b = { jid: 'b', name: 'B', kind: 'direct' as const };
const canal = { jid: 'canal', name: 'Canal', kind: 'channel' as const };

function scenario(name: string, run: () => Promise<void> | void): Promise<void> {
  return Promise.resolve(run()).then(() => { console.log(`ok ${name}`); });
}

await scenario('interfaz, arranque y limpieza', async () => {
  resetEnvironment();
  setAppState('connected', false);
  selectConversation(null);
  const mounted = mountController(true);
  const { controller } = mounted;
  assert.deepEqual(Object.keys(controller), [
    'historical', 'recent', 'around', 'retryMessage', 'isRetrying', 'chat', 'painted', 'messages',
    'nextBefore', 'loadingOlder', 'olderPhase', 'loadingFirst', 'loadError', 'actionError',
    'replyTo', 'pinned', 'presence', 'openSelection', 'loadOlder', 'retryOlder', 'retryFirstPage',
    'send', 'sendMedia', 'sendDropped', 'removeAttachment', 'setMessages', 'scheduleDemoVoice',
    'toggleStar', 'react', 'setReply', 'setTyping', 'clearActionError', 'getDraft', 'setDraft', 'start',
  ]);
  assert.equal(controller.chat?.jid, undefined);
  assert.equal(controller.painted, true);
  assert.equal(controller.messages.length, 0);
  assert.equal(controller.historical, false);
  assert.equal(controller.actionError, '');
  assert.equal(count('draft:start'), 1);
  assert.equal(count('failed:start'), 1);
  assert.equal(count('media:start'), 1);
  assert.equal(count('presence:start'), 1);
  assert.equal(count('events:start'), 1);
  assert.equal(count('account:subscribe'), 1);
  assert.ok(hooks.accountListener);

  resetLog();
  controller.openSelection(a);
  await wait();
  assert.equal(controller.chat?.jid, 'a');
  assert.equal(controller.messages[0]?.id, 'm-a');
  assert.ok(has('notif:setActiveChat', (jid) => jid === 'a'));
  assert.ok(has('wa:clearDropped', (active, batchId, jid) => active === true && batchId === undefined && jid === 'a'));
  assert.ok(has('wa:subscribePresence', (jid) => jid === 'a'));
  assert.ok(has('draft:open', (jid) => jid === 'a'));
  assert.ok(has('failed:open', (jid) => jid === 'a'));
  assert.ok(has('wa:markRead', (jid) => jid === 'a'));

  // Ocultar la ventana guarda borradores; mostrarla no.
  resetLog();
  setVisibility('hidden');
  documentTarget.dispatchEvent(new Event('visibilitychange'));
  documentTarget.dispatchEvent(new Event('visibilitychange'));
  assert.equal(count('draft:flushAll'), 2);
  setVisibility('visible');
  documentTarget.dispatchEvent(new Event('visibilitychange'));
  assert.equal(count('draft:flushAll'), 2);

  // Cambiar de sección guarda borradores, limpia adjuntos soltados y avisa el chat.
  resetLog();
  windowTarget.dispatchEvent(new CustomEvent('shell-view-changed'));
  assert.equal(count('draft:flushAll'), 1);
  assert.equal(count('media:clearDropped'), 1);
  assert.ok(has('notif:setActiveChat', (jid) => jid === 'a'));

  // Destruir: stops, bajas de listeners, chat activo a null y typing off final.
  resetLog();
  mounted.stop();
  assert.ok(has('failed:stop'));
  assert.ok(has('draft:dispose'));
  assert.ok(has('media:stop'));
  assert.ok(has('presence:stop'));
  assert.ok(has('events:stop'));
  assert.ok(has('account:unsubscribe'));
  assert.ok(has('notif:setActiveChat', (jid) => jid === null));
  assert.ok(has('wa:setTyping', (jid, typing) => jid === 'a' && typing === false));
  assert.equal(hooks.accountListener, null);
  const before = calls.length;
  setVisibility('hidden');
  documentTarget.dispatchEvent(new Event('visibilitychange'));
  windowTarget.dispatchEvent(new CustomEvent('shell-view-changed'));
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'disconnected' } }));
  windowTarget.dispatchEvent(new CustomEvent('wa-attachment-discard', { detail: page('x') }));
  await wait();
  assert.equal(calls.length, before, 'ningún listener debe quedar vivo tras destruir');
  mounted.dispose();

  // La conversación inicial del bus se abre al arrancar.
  resetEnvironment();
  setAppState('connected', false);
  selectConversation(b);
  const initial = mountController(true);
  await wait();
  assert.equal(initial.controller.chat?.jid, 'b');
  assert.ok(has('draft:open', (jid) => jid === 'b'));
  initial.dispose();
  selectConversation(null);

  // Con bloqueo inicial, openSelection no hace nada.
  resetEnvironment();
  setAppState('connected', true);
  const locked = mountController(true);
  locked.controller.openSelection(a);
  await wait();
  assert.equal(locked.controller.chat, null);
  assert.equal(count('draft:open'), 0);
  locked.dispose();
});

await scenario('bloqueo y cambio de cuenta', async () => {
  resetEnvironment();
  setAppState('connected', false);
  selectConversation(null);
  const mounted = mountController(true);
  const { controller } = mounted;
  controller.openSelection(a);
  await wait();
  controller.setDraft('a', 'hola');
  assert.equal(controller.getDraft('a'), 'hola');
  controller.setReply(page('quote', 'a'));
  assert.equal(controller.replyTo?.id, 'quote');
  uploads.put(page('upl', 'a'));
  assert.equal(uploads.has('upl'), true);
  controller.setTyping(true);
  assert.ok(has('wa:setTyping', (jid, typing) => jid === 'a' && typing === true));

  resetLog();
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  await wait();
  assert.equal(controller.chat?.jid, undefined);
  assert.equal(controller.messages.length, 0);
  assert.equal(controller.replyTo, null);
  assert.equal(controller.pinned, null);
  assert.equal(controller.historical, false);
  assert.equal(controller.actionError, '');
  assert.deepEqual(controller.presence, { typing: false, online: null });
  assert.equal(uploads.has('upl'), false);
  assert.equal(count('failed:invalidate'), 1);
  assert.equal(count('failed:open'), 0);
  assert.equal(count('draft:clearAll'), 1);
  assert.equal(count('media:clearMediaUi'), 1);
  assert.ok(has('wa:setTyping', (jid, typing) => jid === 'a' && typing === false));
  assert.ok(has('notif:setActiveChat', (jid) => jid === null));
  assert.ok(has('wa:clearDropped', (active) => active === false));

  // Bloqueado: ignora selección y repeticiones del mismo estado.
  resetLog();
  controller.openSelection(b);
  await wait();
  assert.equal(controller.chat?.jid, undefined);
  assert.equal(calls.length, 0);
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  assert.equal(calls.length, 0);

  // Desbloquear no reabre nada por sí solo; avisa chat activo null.
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));
  assert.equal(count('failed:invalidate'), 1);
  assert.equal(count('failed:open'), 0);
  assert.ok(has('notif:setActiveChat', (jid) => jid === null));

  // Tras desbloquear se puede abrir otro chat; un canal no envía typing al bloquear.
  controller.openSelection(canal);
  await wait();
  assert.equal(controller.chat?.jid, 'canal');
  resetLog();
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  assert.equal(count('wa:setTyping'), 0);
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));

  // Cambio de cuenta: reload se ignora; reset limpia todo y apaga typing si hay conexión.
  controller.openSelection(a);
  await wait();
  resetLog();
  controller.setDraft('a', 'x');
  resetLog();
  hooks.accountListener!({ type: 'reload', generation: 1 });
  await wait();
  assert.equal(controller.chat?.jid, 'a');
  assert.equal(calls.length, 0);
  uploads.put(page('upl2', 'a'));
  resetLog();
  hooks.accountListener!({ type: 'reset', generation: 2 });
  await wait();
  assert.equal(controller.chat?.jid, undefined);
  assert.equal(controller.messages.length, 0);
  assert.equal(uploads.has('upl2'), false);
  assert.equal(count('failed:invalidate'), 1);
  assert.equal(count('draft:clearAll'), 1);
  assert.equal(count('media:clearMediaUi'), 1);
  assert.ok(has('wa:setTyping', (jid, typing) => jid === 'a' && typing === false));
  assert.ok(has('notif:setActiveChat', (jid) => jid === null));

  // Sin conexión, el reset no manda typing.
  controller.openSelection(a);
  await wait();
  windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'disconnected' } }));
  await wait();
  resetLog();
  hooks.accountListener!({ type: 'reset', generation: 3 });
  await wait();
  assert.equal(controller.chat?.jid, undefined);
  assert.equal(count('wa:setTyping'), 0);
  mounted.dispose();
});

await scenario('cambio de chat, borradores, conexión, eventos y leído', async () => {
  resetEnvironment();
  setAppState('connected', false);
  selectConversation(null);
  const mounted = mountController(true);
  const { controller } = mounted;
  controller.openSelection(a);
  await wait();
  assert.equal(count('wa:markRead'), 1);

  // Mismo jid: solo cambia metadatos, sin recargar ni mover borradores.
  resetLog();
  controller.openSelection({ ...a, name: 'A2', archived: true });
  await wait();
  assert.equal(controller.chat?.name, 'A2');
  assert.equal(controller.chat?.archived, true);
  assert.equal(count('wa:messagesList'), 0);
  assert.equal(count('draft:flush'), 0);
  assert.equal(count('draft:open'), 0);
  controller.openSelection(a);
  assert.equal(controller.chat?.name, 'A');

  // Cambio de chat: flush del borrador anterior, typing off, open del nuevo y cita privada.
  controller.setTyping(true);
  controller.setDraft('a', 'borrador');
  setPrivateReply('b', page('quote-b', 'b'));
  resetLog();
  controller.openSelection(b);
  await wait();
  const flushIndex = indexOf('draft:flush', (jid) => jid === 'a');
  const typingIndex = indexOf('wa:setTyping', (jid, typing) => jid === 'a' && typing === false);
  const openIndex = indexOf('draft:open', (jid) => jid === 'b');
  assert.ok(flushIndex >= 0 && typingIndex > flushIndex && openIndex > typingIndex);
  assert.equal(controller.chat?.jid, 'b');
  assert.equal(controller.replyTo?.id, 'quote-b');
  assert.equal(controller.messages[0]?.id, 'm-b');
  assert.ok(has('failed:open', (jid) => jid === 'b'));
  assert.ok(has('notif:setActiveChat', (jid) => jid === 'b'));
  assert.ok(has('wa:clearDropped', (active, _batchId, jid) => active === true && jid === 'b'));
  assert.ok(has('draft:open', (jid) => jid === 'b'));

  controller.setReply(page('q2', 'b'));
  assert.equal(controller.replyTo?.id, 'q2');
  controller.setReply(null);
  assert.equal(controller.replyTo, null);

  // Solo lectura: ignora cita y typing; clearDropped no activa.
  controller.openSelection(canal);
  await wait();
  controller.setReply(page('q3', 'canal'));
  assert.equal(controller.replyTo, null);
  assert.ok(has('wa:clearDropped', (active, _b, jid) => active === false && jid === 'canal'));
  resetLog();
  controller.setTyping(true);
  assert.equal(count('wa:setTyping'), 0);

  // Cerrar conversación guarda el borrador, vacía y avisa null.
  resetLog();
  controller.openSelection(null);
  await wait();
  assert.equal(controller.chat?.jid, undefined);
  assert.equal(controller.messages.length, 0);
  assert.ok(has('draft:flush', (jid) => jid === 'canal'));
  assert.ok(has('notif:setActiveChat', (jid) => jid === null));

  // Eventos en vivo: fijado y reacción se aplican a la conversación activa.
  controller.openSelection(a);
  await wait();
  resetLog();
  hooks.handlers!.applyPinned({ id: 'p1', preview: 'Fijado' });
  assert.equal(controller.pinned?.id, 'p1');
  hooks.handlers!.applyReaction('m-a', [{ emoji: '👍', count: 1, from_me: true }]);
  assert.equal(controller.messages.find((message) => message.id === 'm-a')?.reactions.length, 1);
  flushSync();

  // Rechazo de adjuntos deja actionError; reconectar lo limpia, avisa drafts.connected y resuscribe.
  hooks.media!.onRejected([{ kind: 'image', code: 'media_too_large', limitMb: 64 }], 1);
  assert.ok(controller.actionError.includes('demasiado grande'));
  resetLog();
  windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'disconnected' } }));
  await wait();
  assert.equal(controller.presence.typing, false);
  assert.equal(controller.presence.online, null);
  assert.equal(count('wa:subscribePresence'), 0);
  windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
  await wait();
  assert.equal(controller.actionError, '');
  assert.ok(has('draft:connected', (jid) => jid === 'a'));
  assert.ok(has('wa:subscribePresence', (jid) => jid === 'a'));

  // Entrante sin foco: no marca; al recuperar el foco marca una vez y limpia pendingRead.
  resetLog();
  setFocused(false);
  hooks.handlers!.upsertIncoming(page('entrante', 'a'));
  await wait();
  assert.equal(count('wa:markRead'), 0);
  assert.ok(controller.messages.some((message) => message.id === 'entrante'));
  setFocused(true);
  windowTarget.dispatchEvent(new Event('focus'));
  await wait();
  assert.deepEqual(calls.filter((call) => call.name === 'wa:markRead').map((call) => call.args[0]), ['a']);
  windowTarget.dispatchEvent(new Event('focus'));
  await wait();
  assert.equal(count('wa:markRead'), 1);
  mounted.dispose();
});

await scenario('modo demo con temporizadores', async () => {
  resetEnvironment();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  interface FakeTimer { id: number; callback: () => void; delay: number; cleared: boolean }
  const timers: FakeTimer[] = [];
  let nextId = 1;
  globalThis.setTimeout = ((callback: () => void, delay?: number) => {
    const timer = { id: nextId++, callback, delay: delay ?? 0, cleared: false };
    timers.push(timer);
    return timer.id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: unknown) => {
    const timer = timers.find((item) => item.id === id);
    if (timer) timer.cleared = true;
  }) as typeof clearTimeout;
  try {
    selectConversation(null);
    const mounted = mountController(false);
    const { controller } = mounted;
    controller.openSelection(a);
    flushSync();
    assert.ok(controller.messages.length > 0);
    assert.ok(controller.messages.every((message) => message.chat_jid === 'a'));
    assert.equal(controller.loadingFirst, false);
    controller.setDraft('a', 'hola demo');
    await controller.send('hola demo');
    const pending = controller.messages.find((message) => message.text === 'hola demo');
    assert.ok(pending);
    assert.equal(pending.status, 'pending');
    assert.equal(controller.getDraft('a'), '');
    const demoTimers = timers.filter((timer) => !timer.cleared);
    assert.equal(demoTimers.length, 3);
    demoTimers.sort((left, right) => left.delay - right.delay).forEach((timer) => timer.callback());
    flushSync();
    assert.equal(controller.messages.find((message) => message.text === 'hola demo')?.status, 'read');

    // Cambiar de chat cancela los temporizadores demo pendientes.
    const beforeVoice = timers.length;
    controller.scheduleDemoVoice('voice', 'a');
    const voiceTimers = timers.slice(beforeVoice);
    assert.equal(voiceTimers.length, 3);
    controller.openSelection(b);
    flushSync();
    assert.ok(voiceTimers.every((timer) => timer.cleared));

    // Destruir también cancela lo que siga pendiente.
    const beforeStop = timers.length;
    controller.scheduleDemoVoice('voice2', 'b');
    const stopTimers = timers.slice(beforeStop);
    assert.equal(stopTimers.length, 3);
    mounted.dispose();
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

console.log('controller lifecycle passed');
