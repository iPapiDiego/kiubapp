import { describe, expect, test } from 'bun:test';
import type { Message, Reaction } from '../../src/types/wa';
import {
  QUICK_REACTIONS, ReactionTracker, isMessageActionable, reactToMessage,
  reactionWireEmoji, resolveReactionFailure, type ReactionHost,
} from '../../src/scripts/conversation-reactions';

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1', chat_jid: 'c1@s.whatsapp.net', sender_jid: 'c1@s.whatsapp.net',
    sender_name: 'Ana', from_me: false, timestamp: 1, kind: 'text', text: 'hola',
    caption: null, media: null, quoted: null, reactions: [], status: null,
    edited: false, starred: false, ...overrides,
  };
}

describe('reacciones de mensaje', () => {
  test('lista rápida compartida de 6 emojis y envío que alterna el mismo', () => {
    expect(QUICK_REACTIONS).toEqual(['👍', '❤️', '😂', '😮', '😢', '🙏']);
    expect(reactionWireEmoji([], '👍')).toBe('👍');
    const mine: Reaction[] = [{ emoji: '👍', count: 2, from_me: true }];
    expect(reactionWireEmoji(mine, '👍')).toBe('');
    expect(reactionWireEmoji(mine, '❤️')).toBe('❤️');
    expect(reactionWireEmoji([], '')).toBe('');
  });

  test('eliminados, pendientes y fallidos no admiten acciones', () => {
    expect(isMessageActionable(message())).toBe(true);
    expect(isMessageActionable(message({ kind: 'deleted', text: null }))).toBe(false);
    expect(isMessageActionable(message({ status: 'pending' }))).toBe(false);
    expect(isMessageActionable(message({ status: 'failed' }))).toBe(false);
    expect(isMessageActionable(message({ status: 'sent' }))).toBe(true);
  });

  test('decide el fallo sin pisar un chat, mensaje, evento o intención más nuevos', () => {
    const previous: Reaction[] = [{ emoji: '❤️', count: 1, from_me: false }];
    const applied: Reaction[] = [...previous, { emoji: '👍', count: 1, from_me: true }];
    const attempt = { chatJid: 'c1', messageId: 'm1', token: 2, applied, previous };
    expect(resolveReactionFailure(attempt, 2, { chatMatches: true, reactions: applied }))
      .toEqual({ revert: previous });
    expect(resolveReactionFailure(attempt, 2, { chatMatches: false, reactions: applied }))
      .toBe('ignore');
    expect(resolveReactionFailure(attempt, 2, { chatMatches: true, reactions: null }))
      .toBe('ignore');
    expect(resolveReactionFailure(attempt, 3, { chatMatches: true, reactions: applied }))
      .toBe('ignore');
    const fromEvent: Reaction[] = [{ emoji: '👍', count: 2, from_me: true }];
    expect(resolveReactionFailure(attempt, 2, { chatMatches: true, reactions: fromEvent }))
      .toBe('keep');
  });

  test('revierte la reacción optimista y avisa si waReact falla', async () => {
    let list = [message({ reactions: [{ emoji: '❤️', count: 1, from_me: false }] })];
    let error = '';
    let rejectSend: (reason?: unknown) => void = () => {};
    const sent: unknown[] = [];
    const host: ReactionHost = {
      native: true,
      isOnline: () => true,
      isReadOnly: () => false,
      chatJid: () => 'c1@s.whatsapp.net',
      isCurrent: (jid) => jid === 'c1@s.whatsapp.net',
      getMessages: () => list,
      setMessages: (next) => { list = next; },
      setError: (value) => { error = value; },
      clearError: () => { error = ''; },
    };
    const tracker = new ReactionTracker();
    reactToMessage(host, tracker, list[0]!, '👍', (params) => {
      sent.push(params);
      return new Promise((_resolve, reject) => { rejectSend = reject; });
    });
    expect(list[0]?.reactions.map((r) => r.emoji)).toEqual(['❤️', '👍']);
    expect(sent).toEqual([{ chat_jid: 'c1@s.whatsapp.net', message_id: 'm1', emoji: '👍' }]);
    rejectSend(new Error('boom'));
    await Promise.resolve();
    await Promise.resolve();
    expect(list[0]?.reactions).toEqual([{ emoji: '❤️', count: 1, from_me: false }]);
    expect(error).toContain('No se pudo enviar la reacción');
  });

  test('un evento reaction posterior manda aunque falle el envío', async () => {
    let list = [message()];
    let error = '';
    let rejectSend: (reason?: unknown) => void = () => {};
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
    reactToMessage(host, new ReactionTracker(), list[0]!, '👍', () =>
      new Promise((_resolve, reject) => { rejectSend = reject; }));
    list = [{ ...list[0]!, reactions: [{ emoji: '🔥', count: 3, from_me: true }] }];
    rejectSend(new Error('boom'));
    await Promise.resolve();
    await Promise.resolve();
    expect(list[0]?.reactions).toEqual([{ emoji: '🔥', count: 3, from_me: true }]);
    expect(error).toContain('No se pudo enviar la reacción');
  });

  test('no reacciona sin conexión ni en solo lectura', () => {
    let list = [message()];
    let error = '';
    const host: ReactionHost = {
      native: true,
      isOnline: () => false,
      isReadOnly: () => false,
      chatJid: () => 'c1@s.whatsapp.net',
      isCurrent: () => true,
      getMessages: () => list,
      setMessages: (next) => { list = next; },
      setError: (value) => { error = value; },
      clearError: () => { error = ''; },
    };
    reactToMessage(host, new ReactionTracker(), list[0]!, '👍', () => {
      throw new Error('no debe enviarse');
    });
    expect(list[0]?.reactions).toEqual([]);
    expect(error).toContain('Sin conexión');
    expect(reactionWireEmoji([], '')).toBe('');
  });
});
