import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message } from '../../src/types/wa';
import { messagePreview } from '../../src/scripts/conversation-logic';
import { exportMediaLine } from '../../src/scripts/export-model';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const UNSUPPORTED = 'Ábrelo en tu teléfono para verlo';

function message(kind: Message['kind'], extra: Partial<Message> = {}): Message {
  return {
    id: 'm1', chat_jid: '123@s.whatsapp.net', sender_jid: '123@s.whatsapp.net',
    sender_name: 'Ana', from_me: false, timestamp: 100, kind,
    text: null, caption: null, media: null, quoted: null, reactions: [],
    status: null, edited: false, starred: false, ...extra,
  };
}

describe('revisión R1-B', () => {
  test('lo desconocido usa la frase nueva en vista previa, exportación y burbuja', () => {
    expect(messagePreview(message('unsupported'))).toBe(UNSUPPORTED);
    expect(exportMediaLine(message('unsupported'))).toBe(UNSUPPORTED);
    expect(messagePreview(message('unsupported', { view_once: true }))).toBe('Visualización única');
    expect(exportMediaLine(message('unsupported', { view_once: true }))).toBe('Mensaje para ver una sola vez');
    const media = read('src/components/whatsapp/conversation/MessageMedia.svelte');
    expect(media).toContain(`unsupported: '${UNSUPPORTED}'`);
    expect(media).not.toContain('Mensaje no compatible');
  });

  test('cualquier ver una vez sin media enseña la tarjeta, aunque el tipo sea foto o vídeo', () => {
    const media = read('src/components/whatsapp/conversation/MessageMedia.svelte');
    expect(media).toContain('message.view_once && !message.media');
    expect(media).not.toContain("message.kind === 'unsupported' && message.view_once");
  });

  test('el almacenamiento que falla enseña Reintentar tras el plazo y waStatus reintenta con tope', () => {
    const source = read('src/scripts/link-device.ts');
    expect(source).toContain('ENGINE_ERROR_DELAY_MS');
    expect(source).toMatch(/storage.*Timer|storageTimer/);
    expect(source).toContain('retryStorage');
    expect(source).toContain('retryUntil(() => waStatus()');
    expect(source).toContain('maxAttempts');
    expect(source).toContain('isSidecarUnavailable');
  });
});
