import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { messagePreview } from '../../src/scripts/conversation-logic';

function message(kind: Message['kind'], caption: string | null = null): Message {
  return {
    id: 'm1',
    chat_jid: '123@g.us',
    sender_jid: '123@s.whatsapp.net',
    sender_name: 'Ana',
    from_me: false,
    timestamp: 100,
    kind,
    text: null,
    caption,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
  };
}

describe('etiquetas de tipos de mensaje', () => {
  test('muestra texto o etiqueta en lugar de no compatible', () => {
    const cases: [Message['kind'], string][] = [
      ['group_invite', 'Invitación a grupo'],
      ['live_location', 'Ubicación en vivo'],
      ['ptv', 'Videomensaje'],
      ['product', 'Producto'],
      ['order', 'Pedido'],
      ['newsletter_invite', 'Invitación a canal'],
      ['event', 'Evento'],
    ];
    for (const [kind, label] of cases) {
      expect(messagePreview(message(kind))).toBe(label);
      expect(messagePreview(message(kind, 'detalle'))).toBe('detalle');
    }
  });
});
