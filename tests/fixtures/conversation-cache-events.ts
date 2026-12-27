/**
 * E3-B · conversación guardada al día con el chat cerrado (controlador real):
 * ediciones, reacciones, estados, mensajes nuevos y borrado llegan a la copia
 * en memoria; «eliminar para todos» deja la fila eliminada sin texto viejo;
 * dos paneles no se pisan; la recarga conserva páginas antiguas sin huecos ni
 * duplicados cuando hay solape demostrable y las descarta si no.
 */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import type { Message, MessagesListResult } from '../../src/types/wa';

type EventListener = (event: { payload: unknown }) => void;
const rawListeners = new Map<string, Set<EventListener>>();
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: EventListener) => {
    let set = rawListeners.get(name);
    if (!set) { set = new Set(); rawListeners.set(name, set); }
    set.add(fn);
    return () => set.delete(fn);
  },
}));

const harness = await import('./two-panes-step2-harness');
const { hooks, mountPanel, mountSplit, cleanup, resetEnvironment, page, deferred, chat, bus, setSaving } = harness;
const { flushSync } = harness;

(globalThis.window as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__.invoke = () => {};

const wait = (ms = 5): Promise<void> => new Promise((done) => setTimeout(done, ms));
function emit(name: string, payload: unknown): void {
  for (const fn of [...(rawListeners.get(name) ?? [])]) fn({ payload });
}
const empty: MessagesListResult = { messages: [], next_before: null, pinned: null };
function msg(id: string, jid: string, extra: Partial<Message> = {}): Message {
  return page(id, jid, extra);
}

// 1) Chat cerrado: todos los eventos actualizan la copia antes de reabrirlo.
await (async () => {
  resetEnvironment();
  bus.resetConversationPanels(false);
  const panel = mountPanel('left');
  await wait();
  const firstPage: MessagesListResult = {
    messages: [
      msg('m1', 'a', { text: 'viejo', timestamp: 1, from_me: true, status: 'sent' }),
      msg('m2', 'a', { text: 'dos', timestamp: 2, from_me: true, status: 'sent' }),
      msg('m4', 'a', { text: 'cuatro', timestamp: 4, from_me: true, status: 'sent' }),
    ],
    next_before: 'antes',
    pinned: null,
  };
  hooks.listImpl = async (jid, before) => {
    if (jid === 'a' && before === null) return firstPage;
    if (jid === 'b') return { ...empty, messages: [msg('mb', 'b')] };
    return empty;
  };
  panel.controller.openSelection(chat('a'));
  await wait();
  assert.deepEqual(panel.controller.messages.map((m) => m.id), ['m1', 'm2', 'm4']);
  // Cerrar a abriendo b (la copia de a queda en memoria).
  panel.controller.openSelection(chat('b'));
  await wait();
  assert.equal(panel.controller.chat?.jid, 'b');

  // Edición (live=false) de m1 y m2, reacción, estado, mensaje nuevo y un histórico que no está.
  emit('wa://message-upsert', { message: { ...firstPage.messages[0]!, text: 'viejo editado', edited: true }, live: false });
  emit('wa://message-upsert', { message: { ...firstPage.messages[1]!, text: 'dos editado', edited: true }, live: false });
  emit('wa://message-upsert', { message: msg('m0', 'a', { text: 'no estaba', timestamp: 0 }), live: false });
  emit('wa://reaction', { chat_jid: 'a', message_id: 'm2', reactions: [{ emoji: '👍', count: 1, from_me: false }] });
  emit('wa://message-status', { chat_jid: 'a', ids: ['m1'], status: 'read' });
  emit('wa://message-upsert', { message: msg('m3', 'a', { text: 'nuevo', timestamp: 3 }), live: true });
  // «Eliminar para todos» llega como message_deleted sin removed (o removed:false).
  emit('wa://message-deleted', { chat_jid: 'a', id: 'm1' });
  emit('wa://message-deleted', { chat_jid: 'a', id: 'm4', removed: false });
  // «Eliminar para mí» llega con removed:true y quita la fila.
  emit('wa://message-deleted', { chat_jid: 'a', id: 'm3', removed: true });
  await wait();

  // Reabrir a con la recarga de la primera página retenida: se ve la copia al instante.
  const pending = deferred<MessagesListResult>();
  hooks.listImpl = (jid) => (jid === 'a' ? pending.promise : Promise.resolve(empty));
  panel.controller.openSelection(chat('a'));
  flushSync();
  const cached = panel.controller.messages;
  assert.deepEqual(cached.map((m) => m.id), ['m1', 'm2', 'm4']);
  const m1 = cached.find((m) => m.id === 'm1')!;
  assert.equal(m1.kind, 'deleted');
  assert.equal(m1.text, null);
  assert.equal(m1.status, 'read');
  const m2 = cached.find((m) => m.id === 'm2')!;
  assert.equal(m2.text, 'dos editado');
  assert.equal(m2.edited, true);
  assert.deepEqual(m2.reactions, [{ emoji: '👍', count: 1, from_me: false }]);
  const m4 = cached.find((m) => m.id === 'm4')!;
  assert.equal(m4.kind, 'deleted');
  assert.equal(m4.text, null);
  assert.ok(cached.every((m) => m.text !== 'viejo' && m.text !== 'viejo editado' && m.text !== 'cuatro' && m.text !== 'nuevo'));
  // La página fresca no trae texto editado viejo: tampoco reaparece el borrado.
  pending.resolve({ ...empty, messages: [msg('m2', 'a', { text: 'dos editado', edited: true, timestamp: 2 }), msg('m4', 'a', { text: 'cuatro', timestamp: 4 })] });
  await wait();
  assert.equal(panel.controller.messages.some((m) => m.text === 'viejo' || m.text === 'dos'), false);
  panel.stop();
  cleanup();
})();

// 2) Dos paneles: cada copia se actualiza sola y no pisa a la otra; ahorro conserva los dos abiertos.
await (async () => {
  resetEnvironment();
  bus.resetConversationPanels(false);
  hooks.listImpl = async (jid) => (jid === 'a'
    ? { ...empty, messages: [msg('ma', 'a', { text: 'a-original', from_me: true, status: 'sent' })] }
    : { ...empty, messages: [msg('mb', 'b', { text: 'b-original', from_me: true, status: 'sent' })] });
  const { left, right } = await mountSplit();
  await wait();
  assert.equal(left.controller.chat?.jid, 'a');
  assert.equal(right.controller.chat?.jid, 'b');

  const editedA = msg('ma', 'a', { text: 'a-editado', edited: true, from_me: true, status: 'sent' });
  const editedB = msg('mb', 'b', { text: 'b-editado', edited: true, from_me: true, status: 'sent' });
  // La vida real: cada panel recibe su evento activo y además el escuchador global de copias.
  left.events.applyEdit(editedA);
  emit('wa://message-upsert', { message: editedA, live: false });
  right.events.applyEdit(editedB);
  emit('wa://message-upsert', { message: editedB, live: false });
  await wait();
  assert.equal(left.controller.messages[0]?.text, 'a-editado');
  assert.equal(right.controller.messages[0]?.text, 'b-editado');

  // Cerrar los dos (sin destruir los paneles) y reabrirlos con la red retenida.
  left.controller.openSelection(null);
  right.controller.openSelection(null);
  const pendingA = deferred<MessagesListResult>();
  const pendingB = deferred<MessagesListResult>();
  hooks.listImpl = (jid) => (jid === 'a' ? pendingA.promise : pendingB.promise);
  left.controller.openSelection(chat('a'));
  right.controller.openSelection(chat('b'));
  flushSync();
  assert.deepEqual(left.controller.messages.map((m) => [m.id, m.text]), [['ma', 'a-editado']]);
  assert.deepEqual(right.controller.messages.map((m) => [m.id, m.text]), [['mb', 'b-editado']]);
  pendingA.resolve({ ...empty, messages: [editedA] });
  pendingB.resolve({ ...empty, messages: [editedB] });
  await wait();

  // Tercer chat c guardado en memoria; al ahorrar se conservan los dos abiertos (a y b), no c.
  hooks.listImpl = async (jid) => {
    if (jid === 'c') return { ...empty, messages: [msg('mc', 'c')] };
    if (jid === 'a') return { ...empty, messages: [editedA] };
    if (jid === 'b') return { ...empty, messages: [editedB] };
    return empty;
  };
  left.controller.openSelection(chat('c'));
  await wait();
  left.controller.openSelection(chat('a'));
  await wait();
  setSaving(true);
  setSaving(false);
  left.controller.openSelection(null);
  right.controller.openSelection(null);
  const pendingA3 = deferred<MessagesListResult>();
  const pendingB3 = deferred<MessagesListResult>();
  hooks.listImpl = (jid) => (jid === 'a' ? pendingA3.promise : pendingB3.promise);
  left.controller.openSelection(chat('a'));
  right.controller.openSelection(chat('b'));
  flushSync();
  assert.deepEqual(left.controller.messages.map((m) => [m.id, m.text]), [['ma', 'a-editado']], 'a sigue guardado');
  assert.deepEqual(right.controller.messages.map((m) => [m.id, m.text]), [['mb', 'b-editado']], 'b sigue guardado');
  pendingA3.resolve(empty);
  pendingB3.resolve(empty);
  await wait();

  // ahorro soltó c; un evento posterior para c no la resucita.
  emit('wa://message-upsert', { message: msg('mc2', 'c', { text: 'no debe volver' }), live: true });
  emit('wa://message-deleted', { chat_jid: 'c', id: 'mc', removed: false });
  await wait();
  const pendingC = deferred<MessagesListResult>();
  hooks.listImpl = () => pendingC.promise;
  left.controller.openSelection(chat('c'));
  flushSync();
  assert.equal(left.controller.messages.length, 0, 'c se soltó en ahorro');
  assert.equal(left.controller.loadingFirst, true);
  pendingC.resolve(empty);
  await wait();

  // Cambio de cuenta: borra las copias y los eventos posteriores no reescriben nada.
  harness.fireAccountReset({ type: 'reset', generation: 9 });
  await wait();
  emit('wa://message-upsert', { message: msg('mb2', 'b', { text: 'de otra cuenta' }), live: true });
  emit('wa://message-upsert', { message: { ...editedB, text: 'b tras reset' }, live: false });
  await wait();
  const pendingA2 = deferred<MessagesListResult>();
  hooks.listImpl = () => pendingA2.promise;
  left.controller.openSelection(chat('b'));
  flushSync();
  assert.equal(left.controller.messages.length, 0, 'tras cambiar de cuenta no hay copia vieja');
  assert.equal(left.controller.loadingFirst, true);
  pendingA2.resolve(empty);
  await wait();
  cleanup();
})();

// 2b) Bloqueada: los eventos no reescriben la copia borrada al bloquear.
await (async () => {
  resetEnvironment();
  bus.resetConversationPanels(false);
  const panel = mountPanel('left');
  await wait();
  hooks.listImpl = async () => ({ ...empty, messages: [msg('ma', 'a', { text: 'antes', from_me: true, status: 'sent' })] });
  panel.controller.openSelection(chat('a'));
  await wait();
  harness.windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
  await wait();
  emit('wa://message-upsert', { message: msg('ma2', 'a', { text: 'con bloqueo' }), live: true });
  emit('wa://message-upsert', { message: msg('ma', 'a', { text: 'editado con bloqueo', edited: true }), live: false });
  emit('wa://message-deleted', { chat_jid: 'a', id: 'ma' });
  await wait();
  harness.windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));
  await wait();
  const pending = deferred<MessagesListResult>();
  hooks.listImpl = () => pending.promise;
  panel.controller.openSelection(chat('a'));
  flushSync();
  assert.equal(panel.controller.messages.length, 0, 'tras bloquear no hay copia vieja ni reescrita');
  assert.equal(panel.controller.loadingFirst, true);
  pending.resolve(empty);
  await wait();
  cleanup();
})();

// 3) Recarga: conserva las páginas antiguas si la página nueva solapa la copia; si no, no inventa huecos.
await (async () => {
  resetEnvironment();
  bus.resetConversationPanels(false);
  const panel = mountPanel('left');
  await wait();
  const oldPage = (ids: number[], before: string | null): MessagesListResult => ({
    messages: ids.map((n) => msg(`m${n}`, 'a', { text: `t${n}`, timestamp: n })),
    next_before: before,
    pinned: null,
  });
  let listCalls = 0;
  hooks.listImpl = async (jid, before) => {
    if (jid === 'b') return { ...empty, messages: [msg('mb', 'b')] };
    listCalls += 1;
    if (listCalls === 1) return oldPage([21, 22, 23, 24, 25], 'c1');
    if (before === 'c1') return oldPage([16, 17, 18, 19, 20], 'c2');
    return empty;
  };
  panel.controller.openSelection(chat('a'));
  await wait();
  await panel.controller.loadOlder();
  await wait();
  assert.deepEqual(panel.controller.messages.map((m) => m.id), ['m16', 'm17', 'm18', 'm19', 'm20', 'm21', 'm22', 'm23', 'm24', 'm25']);
  assert.equal(panel.controller.nextBefore, 'c2');

  // Cambiar a b guarda a en memoria; al volver, la página nueva solapa m21..m25 y trae m26..m30.
  panel.controller.openSelection(chat('b'));
  await wait();
  const pending = deferred<MessagesListResult>();
  hooks.listImpl = (jid) => (jid === 'a' ? pending.promise : Promise.resolve(empty));
  panel.controller.openSelection(chat('a'));
  await wait();
  pending.resolve(oldPage([21, 22, 23, 24, 25, 26, 27, 28, 29, 30], 'nuevo-cursor'));
  await wait();
  assert.deepEqual(
    panel.controller.messages.map((m) => m.id),
    ['m16', 'm17', 'm18', 'm19', 'm20', 'm21', 'm22', 'm23', 'm24', 'm25', 'm26', 'm27', 'm28', 'm29', 'm30'],
    'conserva las páginas antiguas sin huecos ni duplicados',
  );
  assert.equal(panel.controller.nextBefore, 'c2', 'el cursor sigue apuntando antes de la página antigua');

  // Sin solape (la página nueva empieza después de todo lo guardado) no se conserva lo viejo.
  panel.controller.openSelection(chat('b'));
  await wait();
  const pending2 = deferred<MessagesListResult>();
  hooks.listImpl = (jid) => (jid === 'a' ? pending2.promise : Promise.resolve(empty));
  panel.controller.openSelection(chat('a'));
  await wait();
  pending2.resolve(oldPage([40, 41, 42], 'mas-viejo'));
  await wait();
  assert.deepEqual(panel.controller.messages.map((m) => m.id), ['m40', 'm41', 'm42']);
  assert.equal(panel.controller.nextBefore, 'mas-viejo');
  panel.stop();
  cleanup();
})();

console.log('conversation cache events passed');
