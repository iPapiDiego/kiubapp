import { expect, test } from 'bun:test';
import { createFailedAttachmentUi, recoveredAttachmentMessage } from '../../src/scripts/failed-attachment-ui';
import { uploads, type MediaActionHost } from '../../src/scripts/conversation-media-actions';
import { messageIdForClient } from '../../src/scripts/conversation-logic';
import type { FailedAttachment } from '../../src/types/failed-attachments';
import type { Message } from '../../src/types/wa';

const jid = '123@g.us';
const item: FailedAttachment = {
  client_id: 'a4d278af-4338-4c13-9861-8902f7d0f40e', chat_jid: jid, kind: 'document', name: 'test.pdf',
  size: 1, caption: 'hola @12345', reply_to: null, created_at: 1, mentions: ['12345@s.whatsapp.net'],
};

function setup() {
  let messages: Message[] = []; let loads = 0;
  const host = {
    native: true, isCurrent: (value: string) => value === jid,
    getMessages: () => messages, setMessages: (list: Message[]) => { messages = list; },
  } as unknown as MediaActionHost;
  const ui = createFailedAttachmentUi(host, () => false, async () => { loads += 1; return [item]; });
  return { ui, messages: () => messages, loads: () => loads };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test('recovery keeps the bubble that is already on its way', async () => {
  uploads.clear();
  const { ui, messages } = setup();
  const original = { ...recoveredAttachmentMessage(item), caption: 'hola @Ana', status: 'failed' as const };
  uploads.put(original);
  ui.open(jid); await settled();
  expect(messages()).toHaveLength(1);
  expect(messages()[0]?.caption).toBe('hola @Ana');
  uploads.clear();
});

test('a media send that fails after unlocking gets its retry back', async () => {
  uploads.clear();
  const { ui, messages, loads } = setup();
  const row = { ...recoveredAttachmentMessage(item), status: 'failed' as const };
  ui.upsert({ ...row, status: 'pending' });
  ui.upsert({ ...row, chat_jid: 'other@g.us' });
  ui.upsert({ ...row, kind: 'text' });
  await settled();
  expect(loads()).toBe(0);
  ui.upsert(row); await settled();
  expect(loads()).toBe(1);
  expect(uploads.has(messageIdForClient(item.client_id))).toBe(true);
  expect(messages()).toHaveLength(1);
  ui.upsert(row); await settled();
  expect(loads()).toBe(1);
  uploads.clear();
});
