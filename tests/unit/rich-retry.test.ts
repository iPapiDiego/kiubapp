import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createRetryClientIds, retryClientIds } from '../../src/scripts/rich-window';
import { retryRichMessage } from '../../src/scripts/rich-send';
import { settle } from '../fixtures/svelte-script-harness';
import type { Message } from '../../src/types/wa';

const scope = globalThis as unknown as Record<string, unknown>;
const msgId = (clientId: string): string => clientId.replace(/-/g, '').toUpperCase();
const UUID = '12345678-1234-4abc-8def-123456789abc';

function sentMessage(clientId: string, status: Message['status'] = 'sent'): Message {
  return {
    id: msgId(clientId), chat_jid: 'c1', sender_jid: '', sender_name: 'Tú', from_me: true,
    timestamp: 1, kind: 'sticker', text: null, caption: null, media: null, quoted: null,
    reactions: [], status, edited: false, starred: false,
  };
}

interface FakeTauri {
  win: EventTarget & Record<string, unknown>;
  listenCalls: number;
  unlistenCalls: number;
  active: Map<string, Set<number>>;
  callbacks: Map<number, (event: unknown) => void>;
  emit(event: string, payload: unknown): void;
  retryResult: (params: Record<string, unknown>) => unknown;
}

function fakeTauri(): FakeTauri {
  let callbackId = 1;
  let eventId = 1;
  const callbacks = new Map<number, (event: unknown) => void>();
  const active = new Map<string, Set<number>>();
  const byEventId = new Map<number, { event: string; handlerId: number }>();
  const hooks: FakeTauri = {
    win: new EventTarget() as EventTarget & Record<string, unknown>,
    listenCalls: 0,
    unlistenCalls: 0,
    active,
    callbacks,
    retryResult: () => ({ message: sentMessage(UUID) }),
    emit(event, payload) {
      for (const id of [...(active.get(event) ?? [])]) {
        const entry = byEventId.get(id);
        if (!entry) continue;
        callbacks.get(entry.handlerId)?.({ event, id, payload });
      }
    },
  };
  hooks.win.__TAURI_INTERNALS__ = {
    transformCallback: (callback: (event: unknown) => void) => {
      const id = callbackId++;
      callbacks.set(id, callback);
      return id;
    },
    invoke: (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'plugin:event|listen') {
        hooks.listenCalls += 1;
        const event = String(args.event);
        const id = eventId++;
        const entry = { event, handlerId: Number(args.handler) };
        byEventId.set(id, entry);
        const set = active.get(event) ?? new Set<number>();
        set.add(id);
        active.set(event, set);
        return Promise.resolve(id);
      }
      if (cmd === 'plugin:event|unlisten') {
        hooks.unlistenCalls += 1;
        const event = String(args.event);
        const id = Number(args.eventId);
        active.get(event)?.delete(id);
        return Promise.resolve();
      }
      if (cmd === 'wa_retry_message') return Promise.resolve(hooks.retryResult(args.params as Record<string, unknown>));
      return Promise.resolve(null);
    },
  };
  hooks.win.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (_event: string, _id: number) => {},
  };
  return hooks;
}

let fake: FakeTauri;
let priorWindow: unknown;

beforeEach(() => {
  priorWindow = scope.window;
  fake = fakeTauri();
  scope.window = fake.win;
  retryClientIds().reset();
});

afterEach(async () => {
  retryClientIds().reset();
  await settle();
  if (priorWindow === undefined) delete scope.window;
  else scope.window = priorWindow;
});

describe('solo se reutiliza el id de un intento que falló y sigue fallido', () => {
  test('sin fallo no se reutiliza; tras fallo sí; tras éxito no', () => {
    let n = 0;
    const ids = createRetryClientIds(() => `id-${++n}`);
    const first = ids.clientFor('k');
    expect(ids.clientFor('k')).not.toBe(first);
    const failed = ids.clientFor('k');
    ids.markFailed('k', failed);
    expect(ids.clientFor('k')).toBe(failed);
    ids.markSent('k', failed);
    expect(ids.clientFor('k')).not.toBe(failed);
  });

  test('un resultado no fallido no guarda el id; un mensaje failed sí', () => {
    let n = 0;
    const ids = createRetryClientIds(() => `id-${++n}`);
    const ok = ids.clientFor('ok');
    ids.markFailed('ok', ok, sentMessage(ok, 'sent'));
    expect(ids.clientFor('ok')).not.toBe(ok);
    const pending = ids.clientFor('pending');
    ids.markFailed('pending', pending, sentMessage(pending, 'pending'));
    expect(ids.clientFor('pending')).not.toBe(pending);
    const failed = ids.clientFor('failed');
    ids.markFailed('failed', failed, sentMessage(failed, 'failed'));
    expect(ids.clientFor('failed')).toBe(failed);
  });

  test('confirmación tardía (mensaje por evento o método) olvida la clave y solo con sent/delivered/read', () => {
    let n = 0;
    const ids = createRetryClientIds(() => `id-${++n}`);
    const id = UUID;
    ids.markFailed('k', id);
    ids.confirmMessage(msgId(id), 'pending');
    ids.confirmMessage(msgId(id), 'failed');
    expect(ids.clientFor('k')).toBe(id);
    ids.confirmMessage(msgId(id).toLowerCase(), 'sent');
    expect(ids.clientFor('k')).not.toBe(id);
    ids.markFailed('k', id);
    ids.confirmMessage(msgId(id), 'delivered');
    expect(ids.clientFor('k')).not.toBe(id);
    ids.markFailed('k', id);
    ids.confirmMessage(msgId(id), 'read');
    expect(ids.clientFor('k')).not.toBe(id);
  });

  test('forgetClientId olvida todas las claves con ese clientId', () => {
    let n = 0;
    const ids = createRetryClientIds(() => `id-${++n}`);
    const shared = ids.clientFor('k1');
    ids.markFailed('k1', shared);
    ids.markFailed('k2', shared);
    ids.forgetClientId(shared);
    expect(ids.clientFor('k1')).not.toBe(shared);
    expect(ids.clientFor('k2')).not.toBe(shared);
  });
});

describe('retryRichMessage y eventos reales', () => {
  test('Reintentar en la burbuja con éxito olvida el clientId; si sigue fallido no', async () => {
    fake.retryResult = () => ({ message: sentMessage(UUID, 'sent') });
    const shared = retryClientIds();
    shared.markFailed('sticker', UUID);
    await settle();
    const returned = await retryRichMessage('c1', UUID);
    await settle();
    expect(returned?.status).toBe('sent');
    expect(shared.clientFor('sticker')).not.toBe(UUID);
  });

  test('Reintentar que devuelve failed no olvida el id', async () => {
    fake.retryResult = () => ({ message: sentMessage(UUID, 'failed') });
    const shared = retryClientIds();
    shared.markFailed('sticker', UUID);
    await settle();
    await retryRichMessage('c1', UUID);
    await settle();
    expect(shared.clientFor('sticker')).toBe(UUID);
  });

  test('confirmación tardía por wa://message-upsert olvida la clave y suelta la escucha', async () => {
    const shared = retryClientIds();
    shared.markFailed('k1', UUID);
    await settle();
    expect(fake.listenCalls).toBe(2);
    fake.emit('wa://message-upsert', { message: sentMessage(UUID, 'sent') });
    await settle();
    expect(shared.clientFor('k1')).not.toBe(UUID);
    expect(fake.unlistenCalls).toBe(2);
    expect(fake.active.get('wa://message-upsert')?.size ?? 0).toBe(0);
    expect(fake.active.get('wa://message-status')?.size ?? 0).toBe(0);
  });

  test('confirmación tardía por wa://message-status (delivered/read) olvida la clave', async () => {
    const shared = retryClientIds();
    shared.markFailed('k1', UUID);
    const other = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    shared.markFailed('k2', other);
    await settle();
    expect(fake.listenCalls).toBe(2);
    fake.emit('wa://message-status', { chat_jid: 'c1', ids: [msgId(UUID)], status: 'failed' });
    fake.emit('wa://message-status', { chat_jid: 'c1', ids: [msgId(UUID)], status: 'pending' });
    await settle();
    expect(shared.clientFor('k1')).toBe(UUID);
    fake.emit('wa://message-status', { chat_jid: 'c1', ids: [msgId(UUID)], status: 'delivered' });
    await settle();
    expect(shared.clientFor('k1')).not.toBe(UUID);
    expect(shared.clientFor('k2')).toBe(other);
    expect(fake.unlistenCalls).toBe(0);
    fake.emit('wa://message-upsert', { message: sentMessage(other, 'read') });
    await settle();
    expect(shared.clientFor('k2')).not.toBe(other);
    expect(fake.unlistenCalls).toBe(2);
  });

  test('un solo vigilante para varias claves y se libera al vaciar', async () => {
    const shared = retryClientIds();
    shared.markFailed('a', UUID);
    shared.markFailed('b', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    shared.markFailed('c', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    await settle();
    expect(fake.listenCalls).toBe(2);
    shared.reset();
    await settle();
    expect(fake.unlistenCalls).toBe(2);
    shared.markFailed('a', UUID);
    await settle();
    expect(fake.listenCalls).toBe(4);
  });

  test('bloquear y cambiar de cuenta vacían el mapa', async () => {
    const shared = retryClientIds();
    shared.markFailed('k1', UUID);
    await settle();
    await settle();
    fake.win.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    await settle();
    expect(shared.clientFor('k1')).not.toBe(UUID);
    expect(fake.unlistenCalls).toBe(2);
    const second = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    shared.markFailed('k2', second);
    await settle();
    fake.win.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'logged_out' } }));
    await settle();
    expect(shared.clientFor('k2')).not.toBe(second);
    expect(fake.unlistenCalls).toBe(4);
  });
});
