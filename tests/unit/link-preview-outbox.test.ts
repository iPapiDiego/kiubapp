import { expect, test } from 'bun:test';
import { ConversationOutbox } from '../../src/scripts/conversation-outbox';
import { createPendingMessage } from '../../src/scripts/conversation-logic';
import { setOutgoingLinkPreview, takeOutgoingLinkPreview } from '../../src/scripts/link-preview-session';
import type { SendTextParams } from '../../src/types/wa';

const token = '0f8b6a52-2a43-4c7e-9d3b-5b2f7c1e8a90';
const preview = { token, url: 'https://example.com/', domain: 'example.com', title: 'Título', description: '', thumb: null, width: 0, height: 0 };

test('la vista efímera solo se entrega al mismo chat y enlace', () => {
  setOutgoingLinkPreview('uno', preview);
  expect(takeOutgoingLinkPreview('dos', preview.url)).toBeNull();
  setOutgoingLinkPreview('uno', preview);
  expect(takeOutgoingLinkPreview('uno', `mira ${preview.url}`)).toEqual(preview);
  expect(takeOutgoingLinkPreview('uno', preview.url)).toBeNull();
});

test('el token, la cita y las menciones sobreviven al fallo y reintento', async () => {
  const calls: SendTextParams[] = [];
  const message = createPendingMessage({ chatJid: 'grupo', text: preview.url, clientId: '12345678-1234-4abc-8def-123456789abc', timestamp: 1 });
  message.quoted = { id: 'cita', sender_name: 'A', preview: 'texto' };
  let attempts = 0;
  const box = new ConversationOutbox(async (params) => {
    calls.push(params);
    if (++attempts === 1) throw new Error('offline');
    return { message: { ...message, status: 'sent' } };
  });
  box.setLinkPreviewToken('grupo', message.id, token);
  box.setMentions('grupo', message.id, ['123@s.whatsapp.net']);
  let last = message;
  await box.send(message, true, (next) => { last = next; });
  expect(last.status).toBe('failed');
  await box.send(last, true, (next) => { last = next; });
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(calls[1]?.link_preview_token).toBe(token);
  expect(calls[1]?.reply_to).toBe('cita');
  expect(calls[1]?.mentions).toEqual(['123@s.whatsapp.net']);
});

test('quitar la tarjeta dura en ese borrador y se limpia al terminarlo', async () => {
  const session = await import('../../src/scripts/link-preview-session');
  session.dismissLinkPreview('uno', preview.url);
  expect(session.isLinkPreviewDismissed('uno', preview.url)).toBe(true);
  expect(session.isLinkPreviewDismissed('dos', preview.url)).toBe(false);
  session.clearLinkPreviewDraft('uno');
  expect(session.isLinkPreviewDismissed('uno', preview.url)).toBe(false);
  session.rememberLinkPreview('uno', preview.url, preview);
  expect(session.cachedLinkPreview('uno', preview.url)?.preview).toEqual(preview);
  session.clearLinkPreviewSession();
  expect(session.cachedLinkPreview('uno', preview.url)).toBeUndefined();
});
