import { describe, expect, test } from 'bun:test';
import type { Message, Reaction, ReactionParams } from '../../src/types/wa';
import { createReactions, type ReactionHost } from '../../src/scripts/conversation-reactions';

function message(reactions: Reaction[] = []): Message {
  return {
    id: 'm1',
    chat_jid: 'c1@s.whatsapp.net',
    sender_jid: 'c1@s.whatsapp.net',
    sender_name: 'Ana',
    from_me: false,
    timestamp: 1,
    kind: 'text',
    text: 'hola',
    caption: null,
    media: null,
    quoted: null,
    reactions,
    status: null,
    edited: false,
    starred: false,
  };
}

interface PendingSend {
  params: ReactionParams;
  resolve: () => void;
  reject: (reason?: unknown) => void;
}

function reloadHarness(initial: Reaction[] = []) {
  let list: Message[] = [message(initial)];
  let error = '';
  const calls: PendingSend[] = [];
  const host: ReactionHost = {
    native: true,
    isOnline: () => true,
    isReadOnly: () => false,
    chatJid: () => 'c1@s.whatsapp.net',
    isCurrent: () => true,
    getMessages: () => list,
    setMessages: (next) => { list = next; },
    setError: (value) => { error = value; },
    clearError: () => { error = ''; },
  };
  const controller = createReactions(host, (params) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ params, resolve, reject });
    }),
  );
  return {
    get reactions() { return list[0]?.reactions ?? []; },
    get error() { return error; },
    get calls() { return calls; },
    react(emoji: string): void {
      controller.react(list[0]!, emoji);
    },
    /** Simula `loadFirstPage`: reemplaza la lista sin emitir evento «reaction». */
    reload(reactions: Reaction[]): void {
      list = [message(reactions)];
    },
  };
}

const mine = (emoji: string): Reaction => ({ emoji, count: 1, from_me: true });
const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('reacciones tras recargar la lista', () => {
  test('recarga seguida de fallo revierte al estado confirmado vigente', async () => {
    const base: Reaction[] = [{ emoji: '🔥', count: 2, from_me: false }];
    const h = reloadHarness(base);
    h.react('👍');
    h.calls[0]!.resolve();
    await flush();
    expect(h.reactions).toEqual([...base, mine('👍')]);

    const reloaded: Reaction[] = [{ emoji: '❤️', count: 1, from_me: false }];
    h.reload(reloaded);
    h.react('😂');
    expect(h.reactions).toEqual([...reloaded, mine('😂')]);
    h.calls[1]!.reject(new Error('fallo'));
    await flush();
    expect(h.reactions).toEqual(reloaded);
    expect(h.error).toContain('No se pudo enviar');
  });

  test('recarga con envío concurrente conserva la base confirmada', async () => {
    const base: Reaction[] = [{ emoji: '🔥', count: 2, from_me: false }];
    const h = reloadHarness(base);
    h.react('👍');
    expect(h.reactions).toEqual([...base, mine('👍')]);

    const reloaded: Reaction[] = [{ emoji: '❤️', count: 1, from_me: false }];
    h.reload(reloaded);
    h.react('😂');
    expect(h.reactions).toEqual([...reloaded, mine('😂')]);
    h.calls[1]!.reject(new Error('fallo'));
    await flush();
    expect(h.reactions).toEqual(base);
    h.calls[0]!.reject(new Error('vieja'));
    await flush();
    expect(h.reactions).toEqual(base);
    expect(h.error).toContain('No se pudo enviar');
  });
});
