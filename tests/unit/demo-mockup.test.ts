import { describe, expect, test } from 'bun:test';
import { DEMO_PRESENCE, demoChatsFor } from '../../src/scripts/demo-chats';
import { demoConversation } from '../../src/scripts/conversation-demo';

describe('datos demo del mockup', () => {
  test('primera pantalla con los seis chats activos y 4 sin leer', () => {
    const chats = demoChatsFor(false);
    expect(chats.map((chat) => chat.name)).toEqual([
      'Sofía Martínez',
      'Mateo Rivera',
      'Familia',
      'Valeria Gómez',
      'Diego Navarro',
      'Viaje Costa Brava',
    ]);
    expect(chats.reduce((sum, chat) => sum + chat.unread, 0)).toBe(4);
    const valeria = chats.find((chat) => chat.name === 'Valeria Gómez');
    expect(valeria?.last?.kind).toBe('voice');
    expect(valeria?.last?.duration_s).toBe(42);
    expect(chats.find((chat) => chat.name === 'Familia')?.last?.sender_name).toBe('Mamá');
    expect(DEMO_PRESENCE['34600000001@s.whatsapp.net']?.typing).toBe(true);
  });

  test('archivados demo con 3 chats y fijado como objeto', () => {
    expect(demoChatsFor(true).map((chat) => chat.name)).toEqual([
      'Edificio Mirador',
      'Proyecto Q4',
      'Envíos Paquetería',
    ]);
    const demo = demoConversation({
      jid: 'demo@s.whatsapp.net',
      name: 'Sofía Martínez',
      kind: 'direct',
    });
    expect(demo.pinned).toEqual({
      id: 'demo-pinned',
      preview: 'Apartamento confirmado para el 15 de julio en la cala',
    });
    expect(demo.messages.some((message) => message.kind === 'voice'
      && message.media?.duration_s === 24)).toBe(true);
  });
});
