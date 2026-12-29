import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  estimateMessageHeight, messagePreview,
} from '../../src/scripts/conversation-logic';
import {
  buildConversationRows, estimateRowHeight, SYSTEM_ROW_HEIGHT,
} from '../../src/scripts/conversation-rows';
import { copyTextFor } from '../../src/scripts/conversation-media';
import { isMessageActionable } from '../../src/scripts/conversation-reactions';
import { canForward } from '../../src/scripts/forward-logic';
import { showsAuthor } from '../../src/scripts/group-authors';
import { messageActionBar, messageMenuActions } from '../../src/scripts/message-menu';
import { extendedMenuGroups } from '../../src/scripts/message-menu-extra';
import { toggleSelection } from '../../src/scripts/selection-logic';

const GROUP = '120363000000000001@g.us';
const SENDER = '34600000001@s.whatsapp.net';
const photo = {
  mime: 'image/jpeg', size: 100, duration_s: 0, file_name: 'foto.jpg', has_thumb: true,
};
const NOW = 200;

function msg(extra: Partial<Message> = {}): Message {
  return {
    id: 's1', chat_jid: GROUP, sender_jid: SENDER, sender_name: 'Ana',
    from_me: false, timestamp: 100, kind: 'system', text: 'Ana añadió a Luis',
    caption: null, media: null, quoted: null, reactions: [], status: null,
    edited: false, starred: false, ...extra,
  };
}

const chatContext = { canPin: true, pinnedId: null as string | null, now: 1000 };

describe('contrato 2.0.0: fila system', () => {
  test('centrada, sin burbuja ni autor ni acciones; no rompe días ni cuadrículas', async () => {
    const system = msg({ id: 'sys-1', timestamp: 101 });
    const before = msg({ id: 'm1', kind: 'text', text: 'hola', timestamp: 100 });
    const after = msg({ id: 'm2', kind: 'text', text: 'adiós', timestamp: 102 });
    const rows = buildConversationRows([before, system, after], NOW, false, []);
    expect(rows.filter((row) => row.kind === 'day')).toHaveLength(1);
    const systemRow = rows.find((row) => row.kind === 'message' && row.message.id === 'sys-1');
    expect(systemRow).toMatchObject({ kind: 'message', message: { kind: 'system' } });
    expect(systemRow?.kind === 'message' ? systemRow.author : 'x').toBeUndefined();
    expect(rows.find((row) => row.kind === 'message' && row.message.id === 'm1'))
      .toMatchObject({ author: 'first' });
    expect(rows.find((row) => row.kind === 'message' && row.message.id === 'm2'))
      .toMatchObject({ author: 'first' });
    expect(showsAuthor(system)).toBe(false);
    expect(estimateRowHeight(systemRow!, 720)).toBe(SYSTEM_ROW_HEIGHT);

    const photos = buildConversationRows([
      msg({ id: 'p1', kind: 'image', media: photo, timestamp: 100 }),
      system,
      msg({ id: 'p2', kind: 'image', media: photo, timestamp: 102 }),
    ], NOW, false, []);
    const photoRows = photos.filter((row) => row.kind === 'message');
    expect(photoRows.map((row) => row.kind === 'message' ? row.message.id : '')).toEqual(['p1', 'sys-1', 'p2']);
    expect(photoRows.every((row) => row.kind === 'message' && row.group === undefined)).toBe(true);

    expect(messagePreview(system)).toBe('Ana añadió a Luis');
    expect(isMessageActionable(system)).toBe(false);
    expect(messageMenuActions(system, { readOnly: false })).toEqual([]);
    expect(messageActionBar(system, { readOnly: false }))
      .toEqual({ reply: false, react: false, menu: false });
    expect(extendedMenuGroups(system, { readOnly: false, platform: 'macos', chat: chatContext })).toEqual([]);
    expect(canForward(system)).toBe(false);
    expect(copyTextFor(system)).toBe('');
    expect(toggleSelection(new Map(), [system]).next.size).toBe(0);
    expect(estimateMessageHeight(system)).toBeLessThan(estimateMessageHeight(before));

    const row = await Bun.file('src/components/whatsapp/conversation/SystemMessageRow.svelte').text();
    expect(row).toContain('data-private');
    expect(row).toContain('role="note"');
    expect(row).toContain('{text ?? \'\'}');
    expect(row).not.toContain('<button');
    expect(row).not.toContain('<time');
    const messageRow = await Bun.file('src/components/whatsapp/conversation/MessageRow.svelte').text();
    expect(messageRow).toContain('SystemMessageRow');
    expect(messageRow).toContain("row.message.kind === 'system'");
  });
});
