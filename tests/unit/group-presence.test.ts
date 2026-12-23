import { describe, expect, test } from 'bun:test';
import { conversationStatusText } from '../../src/scripts/conversation-logic';
import { isDirectPresenceJid, supportsOnlinePresence } from '../../src/scripts/chats-logic';
import { demoConversation } from '../../src/scripts/conversation-demo';

describe('presencia en grupos y difusiones', () => {
  test('un grupo nunca muestra «En línea» pero sí «Escribiendo…»', () => {
    expect(conversationStatusText('group', { typing: false, online: true })).toBe(
      'Cifrado de extremo a extremo',
    );
    expect(conversationStatusText('group', { typing: true, online: true })).toBe('Escribiendo…');
    expect(conversationStatusText('direct', { typing: false, online: true })).toBe(
      'En línea · Cifrado de extremo a extremo',
    );
  });

  test('solo los chats directos admiten estado en línea', () => {
    expect(supportsOnlinePresence('direct')).toBe(true);
    for (const kind of ['group', 'channel', 'broadcast'] as const) {
      expect(supportsOnlinePresence(kind)).toBe(false);
    }
    expect(isDirectPresenceJid('123@s.whatsapp.net')).toBe(true);
    expect(isDirectPresenceJid('123@lid')).toBe(true);
    for (const jid of ['123@g.us', '123@newsletter', '123@broadcast']) {
      expect(isDirectPresenceJid(jid)).toBe(false);
    }
  });

  test('el modo demo no pinta en línea en grupos', () => {
    const group = demoConversation({ jid: '123@g.us', name: 'Grupo', kind: 'group' });
    expect(group.presence.online).toBeNull();
    const direct = demoConversation({ jid: '123@s.whatsapp.net', name: 'Ana', kind: 'direct' });
    expect(direct.presence.online).toBe(true);
  });
});
