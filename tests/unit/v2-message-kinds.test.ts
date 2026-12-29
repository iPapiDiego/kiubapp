import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { chatPreview } from '../../src/scripts/chat-preview';
import { starredPreview } from '../../src/components/whatsapp/info/chat-info-logic';
import { messagePreview } from '../../src/scripts/conversation-logic';
import {
  buildExportDocument, EXPORT_KIND_LABEL, exportMediaLine,
} from '../../src/scripts/export-model';
import { canForward } from '../../src/scripts/forward-logic';
import { messageCategory, messagePreviewText } from '../../src/scripts/media-format';
import {
  quotedBubbleContent, quotedTypeMeta,
} from '../../src/scripts/quoted-logic';

function message(kind: Message['kind'], extra: Partial<Message> = {}): Message {
  return {
    id: 'm1', chat_jid: '123@s.whatsapp.net', sender_jid: '123@s.whatsapp.net',
    sender_name: 'Ana', from_me: false, timestamp: 100, kind,
    text: null, caption: null, media: null, quoted: null, reactions: [],
    status: null, edited: false, starred: false, ...extra,
  };
}

describe('contrato 2.0.0: tipos waiting y system en lógica, vistas previas y exportación', () => {
  test('vista previa, citas, exportación, destacados, galería y reenvío', () => {
    expect(messagePreview(message('waiting'))).toBe('Esperando el mensaje');
    expect(messagePreview(message('system', { text: 'Ana añadió a Luis' }))).toBe('Ana añadió a Luis');

    expect(chatPreview({ preview: '', from_me: false, timestamp: 1, status: null, kind: 'waiting' }))
      .toEqual({ icon: 'schedule', text: 'Esperando el mensaje' });
    expect(chatPreview({
      preview: 'Ana añadió a Luis', from_me: false, timestamp: 1, status: null, kind: 'system',
    })).toEqual({ icon: null, text: 'Ana añadió a Luis' });

    expect(quotedTypeMeta('waiting')).toEqual({ icon: 'schedule', label: 'Esperando el mensaje' });
    expect(quotedTypeMeta('system')).toBeNull();
    expect(quotedBubbleContent({
      id: 'm1', sender_name: 'Ana', preview: 'Esperando el mensaje', kind: 'waiting',
    })).toEqual({
      type: { icon: 'schedule', label: 'Esperando el mensaje' },
      text: '', thumbnail: false, unavailable: false,
    });
    expect(quotedBubbleContent({
      id: 'm2', sender_name: 'Ana', preview: 'Ana añadió a Luis', kind: 'system',
    }).text).toBe('Ana añadió a Luis');

    expect(EXPORT_KIND_LABEL.waiting).toBe('Esperando el mensaje');
    expect(EXPORT_KIND_LABEL.system).toBe('Aviso del sistema');
    expect(exportMediaLine(message('waiting'))).toBe('Esperando el mensaje');
    expect(exportMediaLine(message('system', { text: 'Ana añadió a Luis' }))).toBeNull();
    const doc = buildExportDocument([
      message('waiting'),
      message('system', { id: 'm2', text: 'Ana añadió a Luis', timestamp: 101 }),
    ], { chatName: 'Grupo', now: new Date(2026, 0, 1) });
    expect(doc.days[0]?.entries.map((entry) => [entry.text, entry.mediaLine])).toEqual([
      [null, 'Esperando el mensaje'],
      ['Ana añadió a Luis', null],
    ]);

    expect(starredPreview(message('waiting'))).toBe('Esperando el mensaje');
    expect(starredPreview(message('system', { text: 'Ana añadió a Luis' }))).toBe('Ana añadió a Luis');
    expect(messagePreviewText(message('waiting'))).toBe('Esperando el mensaje');
    expect(messageCategory(message('waiting'))).toBeNull();
    expect(messageCategory(message('system'))).toBeNull();
    expect(canForward(message('waiting'))).toBe(false);
    expect(canForward(message('system', { text: 'Ana añadió a Luis' }))).toBe(false);
  });

  test('MessageMedia declara etiquetas para ambos tipos', async () => {
    const source = await Bun.file('src/components/whatsapp/conversation/MessageMedia.svelte').text();
    expect(source).toContain('waiting:');
    expect(source).toContain('system:');
  });
});
