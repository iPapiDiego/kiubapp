import { describe, expect, test } from 'bun:test';
import { chatPreview } from '../../src/scripts/chat-preview';
import { quotedTypeMeta } from '../../src/scripts/quoted-logic';
import type { ChatLast } from '../../src/types/wa';

function last(overrides: Partial<ChatLast>): ChatLast {
  return { preview: '', from_me: false, timestamp: 1, status: null, kind: 'text', ...overrides };
}

describe('vista previa de la lista de chats', () => {
  test('quita la etiqueta multimedia que genera la app y deja icono local', () => {
    expect(chatPreview(last({ kind: 'image', preview: '📷 Foto' })))
      .toEqual({ icon: 'photo', text: 'Foto' });
    expect(chatPreview(last({ kind: 'video', preview: '🎥 Vídeo' })))
      .toEqual({ icon: 'movie', text: 'Vídeo' });
    expect(chatPreview(last({ kind: 'video', preview: '📹 Video' })))
      .toEqual({ icon: 'movie', text: 'Vídeo' });
    expect(chatPreview(last({ kind: 'audio', preview: '🎤 Audio (0:42)' })))
      .toEqual({ icon: 'music_note', text: 'Audio (0:42)' });
    expect(chatPreview(last({ kind: 'voice', preview: '🎤 Nota de voz', duration_s: 12 })))
      .toEqual({ icon: 'mic', text: 'Nota de voz (0:12)' });
    expect(chatPreview(last({ kind: 'document', preview: '📄 Documento' })))
      .toEqual({ icon: 'description', text: 'Documento' });
    expect(chatPreview(last({ kind: 'sticker', preview: 'Sticker' })))
      .toEqual({ icon: 'mood', text: 'Sticker' });
  });

  test('conserva el emoji escrito por la persona y no toca textos ni tipos sin multimedia', () => {
    expect(chatPreview(last({ kind: 'image', preview: '📸 Mis vacaciones' })))
      .toEqual({ icon: 'photo', text: '📸 Mis vacaciones' });
    expect(chatPreview(last({ kind: 'image', preview: '📷 Foto mía' })))
      .toEqual({ icon: 'photo', text: '📷 Foto mía' });
    expect(chatPreview(last({ kind: 'text', preview: '😀 Hola' })))
      .toEqual({ icon: null, text: '😀 Hola' });
    expect(chatPreview(last({ kind: 'text', preview: '📷 Foto' })))
      .toEqual({ icon: null, text: '📷 Foto' });
    expect(chatPreview(last({ kind: undefined, preview: '🎥 Vídeo' })))
      .toEqual({ icon: null, text: '🎥 Vídeo' });
    expect(chatPreview(null)).toEqual({ icon: null, text: 'Sin mensajes' });
  });

  test('reutiliza los iconos de quoted-logic para cada tipo multimedia', () => {
    for (const kind of ['image', 'video', 'audio', 'voice', 'document', 'sticker', 'location'] as const) {
      expect(chatPreview(last({ kind, preview: 'texto' })).icon).toBe(quotedTypeMeta(kind)?.icon ?? null);
    }
  });
});
