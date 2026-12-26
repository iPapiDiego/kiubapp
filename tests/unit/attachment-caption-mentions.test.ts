import { expect, test } from 'bun:test';
import { sendDroppedAction, type MediaActionHost } from '../../src/scripts/conversation-media-actions';
import { mentionDrafts } from '../../src/scripts/mentions-state';
import type { AttachmentOrder, Message } from '../../src/types/wa';

test('a group caption sends its mentions with the attachment', async () => {
  const jid = '123@g.us'; const display = 'Hola @Ana';
  mentionDrafts.save(jid, display, [{ start:5, end:9, label:'@Ana', jid:'12345@s.whatsapp.net' }]);
  let orders: AttachmentOrder[] = []; let messages: Message[] = [];
  const file = { batchId:'b', index:0, name:'test.pdf', kind:'document' as const, size:4, preview:null };
  const host: MediaActionHost = { native:true, chatJid:jid, isCurrent:() => true, getMessages:() => messages, setMessages:(value) => { messages=value; }, getReply:() => null, clearReply:() => {}, getCaption:() => display, clearDraft:() => {}, dropped:() => [file], setDropped:() => {}, scheduleDemo:() => {}, enqueue:async (_batch, value) => { orders=value; } };
  await sendDroppedAction(host, 'document', async (_index, _jid, _kind, _caption, _reply, id) => ({ message:{ ...messages[0]!, id:id.replaceAll('-', '').toUpperCase(), status:'sent' } }));
  expect(orders[0]?.caption).toBe('Hola @12345');
  expect(orders[0]?.mentions).toEqual(['12345@s.whatsapp.net']);
  mentionDrafts.clearAll();
});
