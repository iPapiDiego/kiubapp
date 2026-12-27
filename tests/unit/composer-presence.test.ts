import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { Attachment, Message } from '../../src/types/wa';
import { loadComposerModules, loadHarnessRuntime, type HarnessRuntime } from '../fixtures/composer-harness';

let runtime: HarnessRuntime;
let modules: Awaited<ReturnType<typeof loadComposerModules>>;
const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const cleanups: Array<() => void> = [];
let reducedMotion = false;

function message(id: string): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'otro@s.whatsapp.net',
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

function attachment(index: number): Attachment {
  return { batchId: 'b1', index, name: `${index}.png`, kind: 'image', size: 1, preview: null };
}

const node = {} as Element;

beforeAll(async () => {
  runtime = await loadHarnessRuntime();
  modules = await loadComposerModules();
});

beforeEach(() => {
  reducedMotion = false;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { matchMedia: (query: string) => ({ matches: reducedMotion && query.includes('reduce') }) },
  });
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
  else delete (globalThis as Record<string, unknown>).window;
});

function mountPresence() {
  const reply = runtime.box<Message | null>(null);
  const files = runtime.box<Attachment[]>([]);
  let presence!: ReturnType<typeof modules.presence.createComposerPresence>;
  const root = runtime.effectRoot(() => {
    presence = modules.presence.createComposerPresence({
      reply: () => reply.value,
      droppedFiles: () => files.value,
    });
  });
  cleanups.push(root);
  runtime.flushSync();
  return { reply, files, presence };
}

describe('presencia de cita y bandeja en el compositor', () => {
  test('conserva la última cita y bandeja visibles mientras salen', async () => {
    const { reply, files, presence } = mountPresence();
    expect(presence.shownReply).toBeNull();
    expect(presence.shownFiles).toEqual([]);

    const first = message('m1');
    reply.value = first;
    runtime.flushSync();
    expect(presence.shownReply).toEqual(first);

    reply.value = null;
    runtime.flushSync();
    expect(presence.shownReply).toEqual(first);

    const second = message('m2');
    reply.value = second;
    runtime.flushSync();
    expect(presence.shownReply).toEqual(second);
    for (let i = 0; i < 5; i += 1) runtime.flushSync();
    expect(presence.shownReply).toEqual(second);

    const firstFiles = files.value;
    files.value = [attachment(0), attachment(1)];
    runtime.flushSync();
    const shownList = files.value;
    expect(shownList).toHaveLength(2);
    expect(presence.shownFiles).toBe(shownList);
    expect(presence.shownFiles).not.toBe(firstFiles);

    files.value = [];
    runtime.flushSync();
    expect(presence.shownFiles).toBe(shownList);

    files.value = [attachment(2)];
    runtime.flushSync();
    const next = files.value;
    expect(presence.shownFiles).toBe(next);
    for (let i = 0; i < 5; i += 1) runtime.flushSync();
    expect(presence.shownFiles).toBe(next);
  });

  test('al enviar la salida dura cero y appear reinicia el estado', () => {
    const { presence } = mountPresence();
    const appear = presence.appear(node);
    expect(appear.duration).toBe(180);
    expect(appear.css(0)).toBe('opacity: 0; transform: translateY(10px)');
    expect(appear.css(1)).toBe('opacity: 1; transform: translateY(0px)');

    const beforeSend = presence.vanish(node);
    expect(beforeSend.duration).toBe(180);
    expect(beforeSend.css!(0.5)).toBe('opacity: 0.5; transform: translateY(5px)');

    presence.markSent();
    expect(presence.vanish(node)).toEqual({ duration: 0 });
    presence.appear(node);
    expect(presence.vanish(node).duration).toBe(180);

    const pop = presence.pop(node);
    expect(pop.duration).toBe(120);
    expect(pop.css(0)).toBe('opacity: 0; transform: scale(0.6)');
    expect(pop.css(0.5)).toBe('opacity: 0.5; transform: scale(0.8)');
    expect(pop.css(1)).toBe('opacity: 1; transform: scale(1)');
  });

  test('con movimiento reducido las duraciones son cero y sin matchMedia se usan las normales', () => {
    const { presence } = mountPresence();
    reducedMotion = true;
    expect(presence.appear(node).duration).toBe(0);
    expect(presence.vanish(node).duration).toBe(0);
    expect(presence.pop(node).duration).toBe(0);
    expect(presence.pop(node).css(0)).toBe('opacity: 0; transform: scale(0.6)');

    (globalThis as unknown as { window: Record<string, unknown> }).window = {};
    expect(presence.appear(node).duration).toBe(180);
    expect(presence.vanish(node).duration).toBe(180);
    expect(presence.pop(node).duration).toBe(120);
  });
});
