import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  applyReactionEvent,
  applyStatusEvent,
  createPendingMessage,
  DraftStore,
  formatClock,
  formatDuration,
  groupMessagesByDay,
  messageIdForClient,
  messagePreview,
  reconcileSent,
  removeMessage,
  toggleMyReaction,
  upsertMessage,
} from '../../src/scripts/conversation-logic';

const now = Math.floor(new Date(2026, 11, 21, 15, 0, 0).getTime() / 1000);
const at = (y: number, m: number, d: number, h = 10, min = 0) =>
  Math.floor(new Date(y, m, d, h, min, 0).getTime() / 1000);

function msg(id: string, timestamp: number, overrides: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp,
    kind: 'text',
    text: id,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

describe('agrupación por día', () => {
  test('separa Hoy, Ayer y fechas con año', () => {
    const messages = [
      msg('hoy', at(2026, 11, 21, 14, 26)),
      msg('ayer', at(2026, 11, 20, 21, 0)),
      msg('dic', at(2026, 11, 12)),
      msg('viejo', at(2025, 11, 28)),
    ];
    const groups = groupMessagesByDay(messages, now);
    expect(groups.map((group) => group.label)).toEqual([
      '28 de diciembre de 2025',
      '12 de diciembre',
      'Ayer',
      'Hoy',
    ]);
    expect(groups.map((group) => group.messages.length)).toEqual([1, 1, 1, 1]);
    const reversed = groupMessagesByDay([...messages].reverse(), now);
    expect(reversed[reversed.length - 1]?.label).toBe('Hoy');
    expect(formatClock(at(2026, 11, 21, 14, 26))).toBe('14:26');
    expect(formatDuration(24)).toBe('0:24');
    expect(formatDuration(125)).toBe('2:05');
  });
});

describe('envío optimista y estados por client_id', () => {
  const clientId = '550e8400-e29b-41d4-a716-446655440000';
  const serverId = '550E8400E29B41D4A716446655440000';

  test('pending pasa a sent al confirmar por client_id', () => {
    expect(messageIdForClient(clientId)).toBe(serverId);
    const pending = createPendingMessage({
      chatJid: 'chat@s.whatsapp.net',
      text: 'Hola',
      clientId,
      timestamp: now,
    });
    expect(pending.id).toBe(serverId);
    expect(pending.status).toBe('pending');
    const sent = applyStatusEvent([pending], { ids: [serverId], status: 'sent' });
    expect(sent[0]?.status).toBe('sent');
    const confirmed = { ...pending, status: 'delivered' as const, timestamp: now + 1 };
    const reconciled = reconcileSent([pending], clientId, confirmed);
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]?.id).toBe(serverId);
    expect(reconciled[0]?.status).toBe('delivered');
    expect(reconcileSent([pending], clientId, confirmed)[0]?.status).not.toBe('pending');
  });

  test('upsert deduplica, borra y aplica reacciones', () => {
    const list = [msg('a', 1)];
    expect(upsertMessage(list, msg('a', 1, { text: 'editado' }))).toHaveLength(1);
    expect(upsertMessage(list, msg('a', 1, { text: 'editado' }))[0]?.text).toBe('editado');
    expect(removeMessage(list, 'a')).toEqual([]);
    const reacted = applyReactionEvent(list, 'a', [{ emoji: '👍', count: 1, from_me: true }]);
    expect(reacted[0]?.reactions[0]?.emoji).toBe('👍');
    let reactions = toggleMyReaction([], '❤️');
    expect(reactions).toEqual([{ emoji: '❤️', count: 1, from_me: true }]);
    reactions = toggleMyReaction(reactions, '👍');
    expect(reactions).toEqual([{ emoji: '👍', count: 1, from_me: true }]);
    expect(toggleMyReaction(reactions, '')).toEqual([]);
  });

  test('cita y previews de mensajes', () => {
    const quoted = msg('q', now - 5, { text: 'Texto original' });
    const pending = createPendingMessage({
      chatJid: 'chat@s.whatsapp.net',
      text: 'Respuesta',
      replyTo: quoted,
      clientId,
      timestamp: now,
    });
    expect(pending.quoted).toEqual({
      id: 'q',
      sender_name: 'Sofía',
      preview: 'Texto original',
    });
    expect(messagePreview(msg('foto', now, { kind: 'image', text: null }))).toBe('📷 Foto');
    expect(messagePreview(msg('borrado', now, { kind: 'deleted' }))).toBe('Mensaje eliminado');
    expect(messagePreview(msg('largo', now, { text: 'á'.repeat(200) }))).toHaveLength(120);
  });
});

describe('borradores por chat', () => {
  test('separa chats, limpia al enviar y al bloquear', () => {
    const drafts = new DraftStore();
    drafts.set('a', 'hola');
    drafts.set('b', 'otro');
    expect(drafts.get('a')).toBe('hola');
    expect(drafts.get('b')).toBe('otro');
    expect(drafts.get('c')).toBe('');
    drafts.clear('a');
    expect(drafts.get('a')).toBe('');
    expect(drafts.get('b')).toBe('otro');
    drafts.set('b', '');
    expect(drafts.size()).toBe(0);
    drafts.set('a', 'x');
    drafts.set('b', 'y');
    drafts.clearAll();
    expect(drafts.size()).toBe(0);
  });
});
