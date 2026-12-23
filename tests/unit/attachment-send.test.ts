import { describe, expect, test } from 'bun:test';
import { sendDroppedAction, type MediaActionHost } from '../../src/scripts/conversation-media-actions';
import type { Attachment, Message } from '../../src/types/wa';

// Solo archivos que admiten pie: ningún caso aquí necesita un mensaje de texto aparte
// (ese recorrido está en tests/integration/attachment-flow.test.ts).
const JID = 'demo-a@s.whatsapp.net';
const OTHER = 'demo-b@s.whatsapp.net';
const file = (index: number, kind: Attachment['kind'] = 'image'): Attachment => ({
  batchId: 'demo', index, name: `demo-${index}`, kind, size: 1024, preview: null,
});
const sent = (clientId: string, jid: string): Message => ({
  id: clientId.replaceAll('-', '').toUpperCase(), chat_jid: jid, sender_jid: '', sender_name: 'Demo',
  from_me: true, timestamp: Math.floor(Date.now() / 1000), kind: 'image', text: null, caption: null,
  media: null, quoted: null, reactions: [], status: 'sent', edited: false, starred: false,
});
interface Call { index: number; jid: string; caption: string | null; replyTo: string | null; clientId: string }

function setup(files: Attachment[], fail: number[] = [], onSend?: (index: number) => void) {
  const state = {
    chat: JID, dropped: files, messages: [] as Message[], calls: [] as Call[],
    drafts: new Map([[JID, 'pie'], [OTHER, 'borrador ajeno']]),
    reply: { ...sent('quoted', JID), from_me: false } as Message | null,
    replyId: '',
  };
  state.replyId = state.reply!.id;
  const host: MediaActionHost = {
    native: true,
    get chatJid() { return state.chat; },
    isCurrent: (jid) => jid === state.chat,
    getMessages: () => state.messages,
    setMessages: (next) => { state.messages = next; },
    getReply: () => state.reply,
    clearReply: () => { state.reply = null; },
    getCaption: (jid) => state.drafts.get(jid) ?? '',
    clearDraft: (jid) => { state.drafts.delete(jid); },
    dropped: () => state.dropped,
    setDropped: (next) => { state.dropped = next; },
    scheduleDemo: () => {},
  };
  const send = async (
    index: number, jid: string, _kind: Attachment['kind'], caption: string | null,
    replyTo: string | null, clientId: string,
  ) => {
    state.calls.push({ index, jid, caption, replyTo, clientId });
    onSend?.(index);
    if (fail.includes(index)) throw new Error('rechazado');
    return { message: sent(clientId, jid) };
  };
  return { state, run: () => sendDroppedAction(host, 'document', send) };
}

describe('envío de varios adjuntos (A3, A4, A6)', () => {
  test('un fallo en medio no corta los demás ni duplica texto o archivo', async () => {
    const { state, run } = setup([file(0), file(1), file(2)], [1]);
    await run();
    expect(state.calls.map((call) => call.index)).toEqual([0, 1, 2]);
    expect(state.calls.map((call) => call.caption)).toEqual(['pie', null, null]);
    expect(new Set(state.calls.map((call) => call.clientId)).size).toBe(3);
    expect(state.dropped.map((item) => item.index).filter((index) => index !== 1)).toEqual([]);
  });

  test('si falla el primero, el pie no salta a otro archivo', async () => {
    const { state, run } = setup([file(0), file(1)], [0]);
    await run();
    expect(state.calls.map((call) => call.caption)).toEqual(['pie', null]);
  });

  test('el pie va al primer archivo que lo admite', async () => {
    const { state, run } = setup([file(0, 'audio'), file(1, 'image')]);
    await run();
    expect(state.calls.map((call) => [call.index, call.caption])).toEqual([[0, null], [1, 'pie']]);
  });

  test('texto y respuesta citada salen una sola vez', async () => {
    const { state, run } = setup([file(0), file(1, 'video'), file(2, 'document')]);
    await run();
    expect(state.calls.filter((call) => call.caption !== null)).toHaveLength(1);
    expect(state.calls.filter((call) => call.replyTo !== null).map((call) => call.replyTo))
      .toEqual([state.replyId]);
    expect(state.reply).toBeNull();
  });

  test('la burbuja aparece antes de que termine el envío', async () => {
    let during: Message[] = [];
    const context = setup([file(0)], [], () => { during = context.state.messages; });
    await context.run();
    expect(during.filter((message) => message.from_me && message.status === 'pending')).toHaveLength(1);
    expect(context.state.messages).toHaveLength(1);
  });

  test('el fallido queda una vez, como burbuja con el clientId enviado', async () => {
    const { state, run } = setup([file(0), file(1), file(2)], [1]);
    await run();
    const failed = state.messages.filter((message) => message.status === 'failed');
    expect(failed.map((message) => message.id))
      .toEqual([state.calls[1]!.clientId.replaceAll('-', '').toUpperCase()]);
    expect(state.messages).toHaveLength(3);
  });

  test('cambiar de chat durante el envío no contamina el otro chat', async () => {
    const context = setup([file(0), file(1)], [], (index) => {
      if (index !== 0) return;
      context.state.chat = OTHER;
      context.state.messages = [];
      context.state.dropped = [];
      context.state.reply = null;
    });
    await context.run();
    expect(context.state.calls.every((call) => call.jid === JID)).toBe(true);
    expect(context.state.messages).toEqual([]);
    expect(context.state.dropped).toEqual([]);
    expect(context.state.drafts.get(OTHER)).toBe('borrador ajeno');
  });

  test('bandeja vacía y borrador limpio al terminar', async () => {
    const { state, run } = setup([file(0), file(1)]);
    expect(await run()).toBe(true);
    expect(state.dropped).toEqual([]);
    expect(state.drafts.has(JID)).toBe(false);
  });

  test('si todo falla, el texto queda en la burbuja y no vuelve al borrador', async () => {
    const { state, run } = setup([file(0), file(1)], [0, 1]);
    expect(await run()).toBe(false);
    expect(state.drafts.get(JID) ?? '').toBe('');
  });
});
