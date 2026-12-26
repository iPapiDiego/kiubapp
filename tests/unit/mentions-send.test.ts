import { describe, expect, test } from 'bun:test';
import { ConversationOutbox } from '../../src/scripts/conversation-outbox';
import { createPendingMessage } from '../../src/scripts/conversation-logic';
import { createTextSender } from '../../src/scripts/conversation-text';
import { applyMentionSelection } from '../../src/scripts/mentions-compose';
import {
  clearMentionDrafts, mentionDrafts, outgoingFromDraft, rememberOutgoingMentions, takeOutgoingMentions,
} from '../../src/scripts/mentions-state';
import type { Participant } from '../../src/types/people';
import type { Message, SendTextParams } from '../../src/types/wa';

const ana: Participant = {
  jid: '34611000001@s.whatsapp.net', name: 'Ana Torres', phone: '+34 611 00 00 01', role: 'member',
};
const luis: Participant = { jid: '900000000000002@lid', name: 'Luis Vega', role: 'member' };

describe('envío de texto con menciones', () => {
  test('el traspaso del borrador convierte el nombre en @número y conserva las menciones', () => {
    const chat = '120363000000000001@g.us';
    clearMentionDrafts(chat);
    const chosen = applyMentionSelection('hola @an', 5, 8, ana, []);
    mentionDrafts.save(chat, chosen.text, chosen.entries);
    expect(outgoingFromDraft(chat, chosen.text)).toEqual({
      text: 'hola @34611000001 ',
      mentions: ['34611000001@s.whatsapp.net'],
    });
    expect(outgoingFromDraft(chat, 'hola @lu')).toEqual({
      text: 'hola @lu',
      mentions: [],
    });
    clearMentionDrafts();
  });

  test('el traspaso pendiente solo entrega las menciones del texto exacto', () => {
    const chosen = applyMentionSelection('@lu', 0, 3, luis, []);
    const sent = rememberOutgoingMentions('g1@g.us', chosen.text, chosen.entries);
    expect(sent).toEqual({ text: '@900000000000002 ', mentions: ['900000000000002@lid'] });
    expect(takeOutgoingMentions('g1@g.us', 'otro texto')).toEqual([]);
    const again = rememberOutgoingMentions('g1@g.us', chosen.text, chosen.entries);
    expect(takeOutgoingMentions('g1@g.us', again.text)).toEqual(['900000000000002@lid']);
    expect(takeOutgoingMentions('g1@g.us', again.text)).toEqual([]);
  });

  test('responder y reintentar un envío fallido conservan las menciones y la cita', async () => {
    const jid = '120363000000000002@g.us';
    const clientId = '12345678-1234-4abc-8def-123456789abc';
    const pending = createPendingMessage({
      chatJid: jid, text: 'hola @34611000001 ', replyTo: null, clientId, timestamp: 1,
    });
    const quoted = { ...pending, id: 'QUOTED', text: 'cita', status: 'sent' as const };
    const message: Message = {
      ...pending,
      quoted: { id: quoted.id, sender_name: 'Ana', preview: 'cita' },
    };
    const calls: SendTextParams[] = [];
    let fail = true;
    const box = new ConversationOutbox(async (params) => {
      calls.push(params);
      if (fail) throw new Error('sin conexión');
      return { message: { ...message, status: 'sent' } };
    });
    box.setMentions(jid, message.id, ['34611000001@s.whatsapp.net']);
    box.put(message);
    const states: Message[] = [];
    await box.send(message, true, (next) => states.push(next));
    expect(states.at(-1)?.status).toBe('failed');
    expect(calls[0]).toEqual({
      chat_jid: jid, text: 'hola @34611000001 ', reply_to: 'QUOTED', client_id: clientId,
      mentions: ['34611000001@s.whatsapp.net'],
    });
    const failed = states.at(-1)!;
    fail = false;
    await box.send(failed, true, (next) => states.push(next));
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect(states.at(-1)?.status).toBe('sent');
    expect(box.merge(jid, [])).toEqual([]);
  });

  test('el controlador de texto consume menciones al responder y al preparar un pie', async () => {
    const chat = { jid: '120363000000000003@g.us', name: 'Grupo', kind: 'group' as const };
    const calls: SendTextParams[] = [];
    let messages: Message[] = [];
    let reply: Message | null = {
      id: 'REPLY1', chat_jid: chat.jid, sender_jid: 'x', sender_name: 'Ana', from_me: false,
      timestamp: 1, kind: 'text', text: 'cita', caption: null, media: null, quoted: null,
      reactions: [], status: null, edited: false, starred: false,
    };
    const box = new ConversationOutbox(async (params) => {
      calls.push(params);
      return { message: { ...createPendingMessage({
        chatJid: params.chat_jid, text: params.text, replyTo: null,
        clientId: params.client_id, timestamp: 2,
      }), status: 'sent' } };
    });
    const sender = createTextSender({
      native: true, outbox: box, getChat: () => chat, getReply: () => reply,
      clearReply: () => { reply = null; }, getMessages: () => messages,
      setMessages: (list) => { messages = list; }, isHistorical: () => false,
      recent: async () => {}, isLoadError: () => false, setActionError: () => {},
      clearDraft: (jid) => { clearMentionDrafts(jid); }, setTyping: () => {},
      scheduleDemo: () => {}, sendQueued: async (message) => {
        await box.send(message, true, () => {});
      }, inTurn: async (_jid, task) => task(),
    });

    const answered = applyMentionSelection('hola @an', 5, 8, ana, []);
    const sent = rememberOutgoingMentions(chat.jid, answered.text, answered.entries);
    await sender.send(sent.text);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls[0]).toEqual({
      chat_jid: chat.jid, text: 'hola @34611000001 ', reply_to: 'REPLY1',
      client_id: expect.any(String), mentions: ['34611000001@s.whatsapp.net'],
    });
    expect(reply).toBeNull();
    expect(messages.find((m) => m.id !== undefined)?.text).toBe('hola @34611000001 ');

    clearMentionDrafts(chat.jid);
    const caption = applyMentionSelection('pie @lu', 4, 7, luis, []);
    mentionDrafts.save(chat.jid, caption.text, caption.entries);
    const runner = sender.prepareText(chat.jid, caption.text);
    expect(runner).toBeFunction();
    await Promise.resolve(runner!());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls[1]).toEqual({
      chat_jid: chat.jid, text: 'pie @900000000000002 ', reply_to: null,
      client_id: expect.any(String), mentions: ['900000000000002@lid'],
    });
    clearMentionDrafts();
  });
});
