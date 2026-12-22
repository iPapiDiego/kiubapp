import { describe, expect, test } from 'bun:test';
import { sendDroppedAction, type MediaActionHost } from '../../src/scripts/conversation-media-actions';
import type { DroppedFile, Message } from '../../src/types/wa';

describe('dropped attachments', () => {
  test('sends mixed kinds independently and retains failed files for retry', async () => {
    let files: DroppedFile[] = [
      { batchId: 'batch', index: 0, name: 'photo.png', kind: 'image', size: 1024, preview: null },
      { batchId: 'batch', index: 1, name: 'video.mp4', kind: 'video', size: 1024, preview: null },
      { batchId: 'batch', index: 2, name: 'report.pdf', kind: 'document', size: 1024, preview: null },
    ];
    let messages: Message[] = [];
    const calls: { kind: string; caption: string | null }[] = [];
    const host: MediaActionHost = {
      native: true, chatJid: '1@s.whatsapp.net', isCurrent: () => true,
      getMessages: () => messages, setMessages: (next) => { messages = next; },
      getReply: () => null, clearReply: () => {}, getCaption: () => 'caption',
      clearDraft: () => {}, dropped: () => files, setDropped: (next) => { files = next; },
      scheduleDemo: () => {},
    };
    const send = async (index: number, _jid: string, kind: DroppedFile['kind'], caption: string | null) => {
      calls.push({ kind, caption });
      if (index === 1) throw new Error('rejected');
      return { message: { id: `m${index}`, timestamp: index } as Message };
    };
    expect(await sendDroppedAction(host, 'document', send)).toBe(true);
    expect(calls).toEqual([
      { kind: 'image', caption: 'caption' }, { kind: 'video', caption: null },
      { kind: 'document', caption: null },
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].index).toBe(1);
    expect(files[0].error).toContain('Inténtalo');
    const retry = async (index: number) => ({ message: { id: `retry${index}`, timestamp: 3 } as Message });
    expect(await sendDroppedAction(host, 'document', retry)).toBe(true);
    expect(files).toEqual([]);
  });
});
