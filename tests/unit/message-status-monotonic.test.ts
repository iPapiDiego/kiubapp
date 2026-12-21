import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  applyStatusEvent,
  createPendingMessage,
  messageIdForClient,
  reconcileSent,
  resolveMessageStatus,
  upsertMessage,
} from '../../src/scripts/conversation-logic';

type Status = Message['status'];

const clientId = '550e8400-e29b-41d4-a716-446655440000';
const serverId = messageIdForClient(clientId);

function msg(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'me@s.whatsapp.net',
    sender_name: 'Tú',
    from_me: true,
    timestamp: 100,
    kind: 'text',
    text: id,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: 'pending',
    edited: false,
    starred: false,
    ...overrides,
  };
}

function pending(): Message {
  return createPendingMessage({
    chatJid: 'chat@s.whatsapp.net',
    text: 'Hola',
    clientId,
    timestamp: 100,
  });
}

describe('estado monotónico de mensajes propios', () => {
  test('resolveMessageStatus nunca baja recibos y trata failed como estado especial', () => {
    const ordered: Status[] = ['pending', 'sent', 'delivered', 'read'];
    for (let i = 0; i < ordered.length; i += 1) {
      for (let j = 0; j < ordered.length; j += 1) {
        const current = ordered[i]!;
        const incoming = ordered[j]!;
        expect(resolveMessageStatus(current, incoming, true)).toBe(
          j > i ? incoming : current,
        );
      }
    }
    for (const current of ['sent', 'delivered', 'read'] as const) {
      expect(resolveMessageStatus(current, 'failed', true)).toBe(current);
    }
    expect(resolveMessageStatus('pending', 'failed', true)).toBe('failed');
    expect(resolveMessageStatus('failed', 'sent', true)).toBe('failed');
    expect(resolveMessageStatus('failed', 'pending', true)).toBe('failed');
    expect(resolveMessageStatus('failed', 'delivered', true)).toBe('delivered');
    expect(resolveMessageStatus('failed', 'read', true)).toBe('read');
    expect(resolveMessageStatus(null, 'sent', true)).toBe('sent');
    expect(resolveMessageStatus('read', null, true)).toBe('read');
    expect(resolveMessageStatus('read', 'sent', false)).toBe('sent');
  });

  test('applyStatusEvent no retrocede estados propios y respeta failed', () => {
    const list = [
      msg('read', { status: 'read' }),
      msg('delivered', { status: 'delivered' }),
      msg('sent', { status: 'sent' }),
      msg('pending', { status: 'pending' }),
      msg('failed', { status: 'failed' }),
      msg('other', { status: 'read' }),
    ];
    const ids = ['read', 'delivered', 'sent', 'pending', 'failed'];
    const regressed = applyStatusEvent(list, { ids, status: 'pending' });
    expect(regressed.map((item) => item.status)).toEqual([
      'read', 'delivered', 'sent', 'pending', 'failed', 'read',
    ]);
    const failed = applyStatusEvent(list, { ids, status: 'failed' });
    expect(failed.map((item) => item.status)).toEqual([
      'read', 'delivered', 'sent', 'failed', 'failed', 'read',
    ]);
    const delivered = applyStatusEvent(list, {
      ids: ['pending', 'failed', 'sent'],
      status: 'delivered',
    });
    expect(delivered.map((item) => item.status)).toEqual([
      'read', 'delivered', 'delivered', 'delivered', 'delivered', 'read',
    ]);
    const read = applyStatusEvent(list, { ids: ['pending', 'failed'], status: 'read' });
    expect(read.map((item) => item.status)).toEqual([
      'read', 'delivered', 'sent', 'read', 'read', 'read',
    ]);
  });

  test('upsertMessage conserva el estado avanzado del mensaje existente', () => {
    const list = [
      msg('a', { status: 'read', text: 'viejo' }),
      msg('b', { status: 'delivered' }),
      msg('c', { status: 'pending' }),
      msg('d', { status: 'sent' }),
      msg('e', { status: 'failed' }),
    ];
    const edited = upsertMessage(list, msg('a', { status: 'delivered', text: 'editado' }));
    expect(edited.find((item) => item.id === 'a')?.status).toBe('read');
    expect(edited.find((item) => item.id === 'a')?.text).toBe('editado');
    expect(upsertMessage(list, msg('b', { status: 'failed' }))[1]?.status).toBe('delivered');
    expect(upsertMessage(list, msg('c', { status: 'failed' }))[2]?.status).toBe('failed');
    expect(upsertMessage(list, msg('d', { status: 'failed' }))[3]?.status).toBe('sent');
    expect(upsertMessage(list, msg('e', { status: 'read' }))[4]?.status).toBe('read');
    expect(upsertMessage(list, msg('e', { status: 'sent' }))[4]?.status).toBe('failed');
    expect(upsertMessage(list, msg('c', { status: 'delivered' }))[2]?.status).toBe('delivered');
  });

  test('reconcileSent rescata el estado más avanzado y no duplica ids', () => {
    const local = pending();
    expect(local.id).toBe(serverId);
    const confirmedSent = { ...local, status: 'sent' as const, timestamp: 101 };
    const keptRead = reconcileSent([{ ...local, status: 'read' }], clientId, confirmedSent);
    expect(keptRead).toHaveLength(1);
    expect(keptRead[0]?.status).toBe('read');
    expect(keptRead[0]?.timestamp).toBe(101);

    const fromFailed = reconcileSent(
      [{ ...local, status: 'failed' }],
      clientId,
      { ...local, status: 'delivered' },
    );
    expect(fromFailed).toHaveLength(1);
    expect(fromFailed[0]?.status).toBe('delivered');

    const keepsSent = reconcileSent(
      [{ ...local, status: 'sent' }],
      clientId,
      { ...local, status: 'failed' },
    );
    expect(keepsSent[0]?.status).toBe('sent');

    const pendingFails = reconcileSent([local], clientId, {
      ...local,
      status: 'failed',
    });
    expect(pendingFails[0]?.status).toBe('failed');

    const deduped = reconcileSent(
      [local, msg(serverId, { status: 'read' })],
      clientId,
      { ...local, status: 'delivered' },
    );
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.status).toBe('read');

    const distinctId = reconcileSent([local], clientId, {
      ...local,
      id: 'OTRO-ID',
      status: 'delivered',
    });
    expect(distinctId).toHaveLength(1);
    expect(distinctId[0]?.id).toBe('OTRO-ID');
    expect(distinctId[0]?.status).toBe('delivered');
  });
});
