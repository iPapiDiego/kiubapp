import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  canDeleteForEveryone, canDeleteForMe, canPinMessage, canShowInfo,
} from '../../src/scripts/action-rules';
import {
  estimateMessageHeight, messagePreview, upsertMessage,
} from '../../src/scripts/conversation-logic';
import { isMessageActionable } from '../../src/scripts/conversation-reactions';
import {
  WAITING_MESSAGE_TEXT, WAITING_PREVIEW_TEXT,
} from '../../src/scripts/message-kinds';
import { messageActionBar, messageMenuActions } from '../../src/scripts/message-menu';
import { extendedMenuGroups } from '../../src/scripts/message-menu-extra';
import { decideArrivals } from '../../src/scripts/message-motion';

const GROUP = '120363000000000001@g.us';

function msg(extra: Partial<Message> = {}): Message {
  return {
    id: 'm1', chat_jid: GROUP, sender_jid: '34600000001@s.whatsapp.net', sender_name: 'Ana',
    from_me: false, timestamp: 100, kind: 'waiting', text: null, caption: null,
    media: null, quoted: null, reactions: [], status: null, edited: false, starred: false,
    ...extra,
  };
}

const chatContext = { canPin: true, pinnedId: null as string | null, now: 1000 };
const menuIds = (message: Message, readOnly = false) =>
  extendedMenuGroups(message, { readOnly, platform: 'macos', chat: chatContext })
    .flatMap((entry) => entry.actions.map((action) => action.id));

describe('contrato 2.0.0: mensaje waiting', () => {
  test('burbuja normal con reloj y texto fijo; sin acciones salvo eliminar para mí', async () => {
    expect(WAITING_MESSAGE_TEXT).toBe('Esperando el mensaje. Puede tardar un momento.');
    expect(WAITING_PREVIEW_TEXT).toBe('Esperando el mensaje');
    expect(messagePreview(msg())).toBe('Esperando el mensaje');
    expect(estimateMessageHeight(msg())).toBeGreaterThan(0);

    expect(isMessageActionable(msg())).toBe(false);
    expect(messageMenuActions(msg(), { readOnly: false })).toEqual([]);
    expect(messageActionBar(msg(), { readOnly: false }))
      .toEqual({ reply: false, react: false, menu: true });
    expect(messageActionBar(msg(), { readOnly: true }))
      .toEqual({ reply: false, react: false, menu: false });
    expect(menuIds(msg())).toEqual(['delete']);
    expect(menuIds(msg(), true)).toEqual([]);
    expect(canDeleteForMe(msg())).toBe(true);
    expect(canDeleteForEveryone(msg(), true, 1000)).toBe(false);
    expect(canPinMessage(msg())).toBe(false);
    expect(canShowInfo(msg())).toBe(false);

    const waiting = await Bun.file('src/components/whatsapp/conversation/WaitingMessage.svelte').text();
    expect(waiting).toContain('name="schedule"');
    expect(waiting).toContain('WAITING_MESSAGE_TEXT');
    const bubble = await Bun.file('src/components/whatsapp/conversation/MessageBubble.svelte').text();
    expect(bubble).toContain('WaitingMessage');
    expect(bubble).toContain('isWaiting');
  });

  test('message_upsert con la misma id sustituye en su sitio y sin animación repetida', () => {
    const waiting = msg({ id: 'w1', timestamp: 100 });
    const list = [msg({ id: 'a', kind: 'text', text: 'antes', timestamp: 90 }), waiting];
    const incoming = msg({
      id: 'w1', kind: 'text', text: 'mensaje real', timestamp: 150, status: 'delivered',
    });
    const replaced = upsertMessage(list, incoming);
    expect(replaced).toHaveLength(2);
    expect(replaced.map((item) => item.id)).toEqual(['a', 'w1']);
    expect(replaced[1]).toMatchObject({ id: 'w1', kind: 'text', text: 'mensaje real', timestamp: 100 });

    const base = { chat: 'c', atBottom: true, loading: false, historical: false, nowSeconds: 150 };
    const first = decideArrivals(null, { ...base, messages: list });
    const second = decideArrivals(first.snapshot, { ...base, messages: replaced });
    expect(second.animate).toEqual([]);
    expect(second.renamed).toEqual([]);
  });
});
