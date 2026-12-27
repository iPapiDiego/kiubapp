import { expect, test } from 'bun:test';
import { ConversationOutbox } from '../../src/scripts/conversation-outbox';
import { createPendingMessage } from '../../src/scripts/conversation-logic';
import type { Message, SendTextParams } from '../../src/types/wa';

test('al reintentar un token ya caducado se muestra el texto simple confirmado', async () => {
  const original = createPendingMessage({ chatJid: 'uno', text: 'https://example.com', clientId: '12345678-1234-4abc-8def-123456789abc', timestamp: 1 });
  original.link = { url: 'https://example.com', domain: 'example.com', title: 'Título', description: '', has_thumb: false };
  let sent: SendTextParams | undefined;
  const box = new ConversationOutbox(async (params) => { sent = params; return { message: { ...original, link: null, status: 'sent' } }; });
  box.setLinkPreviewToken('uno', original.id, '0f8b6a52-2a43-4c7e-9d3b-5b2f7c1e8a90');
  let visible: Message = original;
  await box.send(original, false, (message) => { visible = message; });
  expect(visible.status).toBe('failed');
  await box.send(visible, true, (message) => { visible = message; });
  expect(sent?.link_preview_token).toBeDefined();
  expect(visible.status).toBe('sent');
  expect(visible.link).toBeNull();
});
