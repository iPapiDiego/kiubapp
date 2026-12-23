import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { conversationStatusText, isReadOnlyKind } from '../../src/scripts/conversation-logic';
import { demoConversation } from '../../src/scripts/conversation-demo';
import { buildGalleryFolders, normalizeChatKind } from '../../src/scripts/media-logic';

describe('conversación en modo solo lectura', () => {
  test('canales y listas de difusión no permiten escritura', () => {
    expect(isReadOnlyKind('channel')).toBe(true);
    expect(isReadOnlyKind('broadcast')).toBe(true);
    expect(isReadOnlyKind('direct')).toBe(false);
    expect(isReadOnlyKind('group')).toBe(false);
  });

  test('canales nunca muestran cifrado de extremo a extremo', () => {
    for (const presence of [
      { typing: false, online: null },
      { typing: false, online: true },
      { typing: true, online: null },
    ]) {
      expect(conversationStatusText('channel', presence)).toBe('');
    }
    expect(conversationStatusText('direct', { typing: false, online: null })).toBe(
      'Cifrado de extremo a extremo',
    );
    expect(conversationStatusText('broadcast', { typing: false, online: null })).toBe(
      'Cifrado de extremo a extremo',
    );
  });

  test('demo sin presencia ni escritura en chats de solo lectura', () => {
    const channel = demoConversation({ jid: '123@newsletter', name: 'Canal', kind: 'channel' });
    const broadcast = demoConversation({ jid: '456@broadcast', name: 'Difusión', kind: 'broadcast' });
    const direct = demoConversation({ jid: '789@s.whatsapp.net', name: 'Contacto', kind: 'direct' });
    expect(channel.presence).toEqual({ typing: false, online: null });
    expect(broadcast.presence).toEqual({ typing: false, online: null });
    expect(direct.presence).toEqual({ typing: true, online: true });
  });
});

describe('tipo real en metadatos multimedia', () => {
  test('conserva channel, broadcast y group', () => {
    expect(normalizeChatKind('channel')).toBe('channel');
    expect(normalizeChatKind('broadcast')).toBe('broadcast');
    expect(normalizeChatKind('group')).toBe('group');
    expect(normalizeChatKind('direct')).toBe('direct');
    expect(normalizeChatKind('unknown')).toBe('direct');
    expect(normalizeChatKind(null)).toBe('direct');
  });

  test('las carpetas de galería conservan el tipo del canal', () => {
    const message: Message = {
      id: 'm1',
      chat_jid: '123@newsletter',
      sender_jid: '123@newsletter',
      sender_name: 'Canal',
      from_me: false,
      timestamp: 100,
      kind: 'image',
      text: null,
      caption: null,
      media: { mime: 'image/jpeg', size: 10, duration_s: 0, file_name: 'a.jpg', has_thumb: true },
      quoted: null,
      reactions: [],
      status: null,
      edited: false,
      starred: false,
    };
    const folders = buildGalleryFolders([message], {
      '123@newsletter': { name: 'Canal', kind: 'channel' },
    });
    expect(folders.find((folder) => folder.chatJid === '123@newsletter')?.kind).toBe('channel');
  });
});
