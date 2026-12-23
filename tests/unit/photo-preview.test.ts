import { describe, expect, test } from 'bun:test';
import { loadPhotoImage, previewUrl } from '../../src/scripts/conversation-media';
import type { Message } from '../../src/types/wa';

const photo = (id: string): Message => ({
  id, chat_jid: '34600000001@s.whatsapp.net', sender_jid: '34600000001@s.whatsapp.net', sender_name: 'Prueba',
  from_me: false, timestamp: 1, kind: 'image', text: null, caption: null,
  media: { mime: 'image/jpeg', size: 1024, duration_s: 0, file_name: 'foto.jpg', has_thumb: false },
  quoted: null, reactions: [], status: null, edited: false, starred: false,
});

describe('vista previa de fotos', () => {
  test('la burbuja pinta la copia reducida cuando existe', async () => {
    const source = async () => ({ url: 'asset://original', preview_url: 'asset://preview', mime: 'image/jpeg' });
    expect(await loadPhotoImage(true, photo('con-preview'), source)).toBe('asset://preview');
  });

  test('sin copia reducida se usa el original', async () => {
    const source = async () => ({ url: 'asset://original', mime: 'image/jpeg' });
    expect(await loadPhotoImage(true, photo('sin-preview'), source)).toBe('asset://original');
    expect(previewUrl(null)).toBeNull();
  });
});
