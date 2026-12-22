import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEscapeGuard } from '../../src/components/whatsapp/info/escape-guard';
import { watchChatCounts, type ChatCountsDeps } from '../../src/components/whatsapp/info/live-counts';
import type { Message } from '../../src/types/wa';

const key = (extra: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({ key: 'Escape', defaultPrevented: false, ...extra }) as KeyboardEvent;

describe('Esc del panel', () => {
  test('no se cierra si había una capa abierta, aunque se desmonte antes de llegar al panel', () => {
    let open = true;
    const guard = createEscapeGuard(() => open);
    const event = key();
    guard.capture(event);
    open = false;
    expect(guard.claims(event)).toBe(false);
    const next = key();
    guard.capture(next);
    expect(guard.claims(next)).toBe(true);
  });

  test('ignora un Esc ya atendido', () => {
    const guard = createEscapeGuard(() => false);
    expect(guard.claims(key({ defaultPrevented: true }))).toBe(false);
  });
});

const message = (id: string, extra: Partial<Message> = {}): Message =>
  ({ id, chat_jid: 'demo', kind: 'image', starred: false, timestamp: 10, ...extra }) as Message;

async function setup() {
  let upsert: (m: Message) => void = () => {};
  let remove: (chat: string, id: string) => void = () => {};
  let stopped = false;
  const deps: ChatCountsDeps = {
    starred: async (_jid, before) => before === null
      ? { items: [{ message: message('s1', { starred: true, kind: 'text' }) }], next_before: 'p2' }
      : { items: [{ message: message('s2', { starred: true, kind: 'text' }) }], next_before: null },
    media: async () => ({ items: [{ message: message('m1') }], next_before: 'más' }),
    listen: async (onUpsert, onDelete) => { upsert = onUpsert; remove = onDelete; return () => { stopped = true; }; },
  };
  let counts = { media: 0, starred: 0 };
  const stop = watchChatCounts('demo', { media: 40, starred: 2 }, (value) => { counts = value; }, deps);
  await Bun.sleep(0);
  return { upsert: (m: Message) => upsert(m), remove: (id: string) => remove('demo', id), counts: () => counts, stop, stopped: () => stopped };
}

describe('contadores en vivo', () => {
  test('destacar y quitar el destacado cambia el número una sola vez', async () => {
    const t = await setup();
    const starred = message('x', { starred: true, kind: 'text' });
    t.upsert(starred);
    t.upsert(starred);
    expect(t.counts().starred).toBe(3);
    t.upsert(message('s2', { kind: 'text' }));
    expect(t.counts().starred).toBe(2);
  });

  test('un archivo recibido suma; repetidos, antiguos y de otro chat no', async () => {
    const t = await setup();
    t.upsert(message('m2', { timestamp: 11, kind: 'video' }));
    t.upsert(message('m2', { timestamp: 11, kind: 'video' }));
    t.upsert(message('m1'));
    t.upsert(message('viejo', { timestamp: 1 }));
    t.upsert(message('otro', { chat_jid: 'z', timestamp: 12 }));
    expect(t.counts().media).toBe(41);
    t.remove('m2');
    expect(t.counts().media).toBe(40);
    t.stop();
    expect(t.stopped()).toBe(true);
  });
});

test('la información solo se pide al abrir, cambiar de chat o reintentar', () => {
  const panel = readFileSync(join(import.meta.dir, '../../src/components/whatsapp/info/ChatInfoPanel.svelte'), 'utf8');
  expect(panel).not.toContain('chat.last');
  expect(panel).not.toContain('$state.snapshot(chat)');
});
