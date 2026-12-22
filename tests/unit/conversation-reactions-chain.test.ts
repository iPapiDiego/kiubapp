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

function harness(initial: Reaction[] = []) {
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
    event(reactions: Reaction[]): void {
      list = [{ ...list[0]!, reactions }];
      controller.applyEvent(list[0]!.id, reactions);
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

describe('reacciones encadenadas y estado confirmado', () => {
  test('si fallan las dos revierte al confirmado y no a la primera optimista', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    expect(h.reactions).toEqual([mine('❤️')]);
    h.calls[0]!.reject(new Error('primera'));
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
    h.calls[1]!.reject(new Error('segunda'));
    await flush();
    expect(h.reactions).toEqual([]);
    expect(h.error).toContain('No se pudo enviar');
  });

  test('con reacción previa confirmada conserva la ajena al fallar ambas', async () => {
    const base: Reaction[] = [{ emoji: '🔥', count: 2, from_me: false }];
    const h = harness(base);
    h.react('👍');
    h.react('❤️');
    expect(h.reactions).toEqual([...base, mine('❤️')]);
    h.calls[1]!.reject(new Error('segunda'));
    await flush();
    expect(h.reactions).toEqual(base);
    h.calls[0]!.reject(new Error('primera'));
    await flush();
    expect(h.reactions).toEqual(base);
    expect(h.error).toContain('No se pudo enviar');
  });

  test('falla la primera y la segunda va bien: queda la segunda', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    h.calls[0]!.reject(new Error('primera'));
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
    h.calls[1]!.resolve();
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
    expect(h.error).toBe('');
  });

  test('falla la primera y la segunda va bien con respuestas inversas', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    h.calls[1]!.resolve();
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
    h.calls[0]!.reject(new Error('primera'));
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
  });

  test('va bien la primera y falla la segunda: revierte a la confirmada primera', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    h.calls[0]!.resolve();
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
    h.calls[1]!.reject(new Error('segunda'));
    await flush();
    expect(h.reactions).toEqual([mine('👍')]);
    expect(h.error).toContain('No se pudo enviar');
  });

  test('falla la segunda antes de resolverse la primera: al resolverse se confirma la primera', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    h.calls[1]!.reject(new Error('segunda'));
    await flush();
    expect(h.reactions).toEqual([]);
    h.calls[0]!.resolve();
    await flush();
    expect(h.reactions).toEqual([mine('👍')]);
  });

  test('si ambas van bien y las respuestas llegan inversas gana la intención más nueva', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    h.calls[1]!.resolve();
    await flush();
    h.calls[0]!.resolve();
    await flush();
    expect(h.reactions).toEqual([mine('❤️')]);
  });

  test('un evento reaction entre medias manda si luego falla el envío', async () => {
    const h = harness();
    h.react('👍');
    const event: Reaction[] = [{ emoji: '😂', count: 1, from_me: false }];
    h.event(event);
    expect(h.reactions).toEqual(event);
    h.calls[0]!.reject(new Error('falla'));
    await flush();
    expect(h.reactions).toEqual(event);
    expect(h.error).toContain('No se pudo enviar');
  });

  test('un evento entre dos intenciones evita volver a un estado viejo', async () => {
    const h = harness();
    h.react('👍');
    const event: Reaction[] = [{ emoji: '😂', count: 1, from_me: false }];
    h.event(event);
    h.react('❤️');
    expect(h.reactions).toEqual([...event, mine('❤️')]);
    h.calls[1]!.reject(new Error('segunda'));
    await flush();
    expect(h.reactions).toEqual(event);
    h.calls[0]!.reject(new Error('primera'));
    await flush();
    expect(h.reactions).toEqual(event);
  });

  test('un evento con las dos intenciones pendientes prevalece ante ambos fallos', async () => {
    const h = harness();
    h.react('👍');
    h.react('❤️');
    const event: Reaction[] = [{ emoji: '🔥', count: 2, from_me: true }];
    h.event(event);
    h.calls[1]!.reject(new Error('segunda'));
    await flush();
    h.calls[0]!.reject(new Error('primera'));
    await flush();
    expect(h.reactions).toEqual(event);
  });
});
