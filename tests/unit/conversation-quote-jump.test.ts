import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message } from '../../src/types/wa';
import {
  centeredScrollTop,
  findMessageRow,
  JUMP_HIGHLIGHT_MS,
  JUMP_NOTICE_MS,
  rowContainsMessage,
  type JumpRowLike,
} from '../../src/scripts/conversation-jump';
import { onMessageJump, requestMessageJump } from '../../src/scripts/conversation-bus';
import {
  hasQuotedThumbnail,
  quotedPreviewContent,
  quotedTypeMeta,
} from '../../src/scripts/quoted-logic';

function msg(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 1,
    kind: 'text',
    text: id,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('vista previa de la cita en el editor', () => {
  test('etiqueta e icono por tipo', () => {
    expect(quotedTypeMeta('image')).toEqual({ icon: 'photo', label: 'Foto' });
    expect(quotedTypeMeta('video')).toEqual({ icon: 'movie', label: 'Vídeo' });
    expect(quotedTypeMeta('voice')).toEqual({ icon: 'mic', label: 'Nota de voz' });
    expect(quotedTypeMeta('audio')).toEqual({ icon: 'music_note', label: 'Audio' });
    expect(quotedTypeMeta('document')).toEqual({ icon: 'description', label: 'Documento' });
    expect(quotedTypeMeta('sticker')).toEqual({ icon: 'mood', label: 'Sticker' });
    expect(quotedTypeMeta('text')).toBeNull();
    expect(quotedTypeMeta('deleted')).toBeNull();
  });

  test('foto con caption muestra tipo, texto y miniatura disponible', () => {
    const photo = msg('p1', {
      kind: 'image',
      text: null,
      caption: '  Mira la cala  ',
      media: { mime: 'image/jpeg', size: 100, duration_s: 0, file_name: 'a.jpg', has_thumb: true },
    });
    expect(quotedPreviewContent(photo, '📷 Foto')).toEqual({
      type: { icon: 'photo', label: 'Foto' },
      text: 'Mira la cala',
      thumbnail: true,
    });
    expect(hasQuotedThumbnail(photo)).toBe(true);
  });

  test('nota de voz y sticker no duplican la etiqueta de tipo', () => {
    const voice = msg('v1', {
      kind: 'voice',
      text: null,
      media: { mime: 'audio/ogg', size: 100, duration_s: 5, file_name: 'voz.ogg', has_thumb: false },
    });
    expect(quotedPreviewContent(voice, '🎤 Audio')).toEqual({
      type: { icon: 'mic', label: 'Nota de voz' },
      text: '',
      thumbnail: false,
    });
    const sticker = msg('s1', {
      kind: 'sticker',
      text: null,
      media: { mime: 'image/webp', size: 100, duration_s: 0, file_name: 's.webp', has_thumb: false },
    });
    expect(quotedPreviewContent(sticker, 'Sticker').type?.label).toBe('Sticker');
    expect(hasQuotedThumbnail(sticker)).toBe(true);
  });

  test('texto y eliminado conservan el texto de vista previa; documento solo con miniatura real', () => {
    expect(quotedPreviewContent(msg('t1'), 'Hola')).toEqual({
      type: null,
      text: 'Hola',
      thumbnail: false,
    });
    expect(quotedPreviewContent(msg('d1', { kind: 'deleted', text: null }), 'Mensaje eliminado')).toEqual({
      type: null,
      text: 'Mensaje eliminado',
      thumbnail: false,
    });
    const doc = msg('doc', {
      kind: 'document',
      text: null,
      media: { mime: 'application/pdf', size: 100, duration_s: 0, file_name: 'a.pdf', has_thumb: false },
    });
    expect(hasQuotedThumbnail(doc)).toBe(false);
    doc.media = { ...doc.media!, has_thumb: true };
    expect(hasQuotedThumbnail(doc)).toBe(true);
    expect(hasQuotedThumbnail(msg('x', { kind: 'image', media: null }))).toBe(false);
  });
});

describe('salto al mensaje citado', () => {
  const rows: JumpRowLike[] = [
    { key: 'day:1', kind: 'day' },
    { key: 'm1', kind: 'message', message: { id: 'm1' } },
    {
      key: 'photos:p1:p3',
      kind: 'message',
      message: { id: 'p3' },
      group: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
    },
    { key: 'm4', kind: 'message', message: { id: 'm4' } },
  ];

  test('encuentra mensajes sueltos y dentro de un grupo de fotos', () => {
    expect(findMessageRow(rows, 'm1')).toBe(1);
    expect(findMessageRow(rows, 'p1')).toBe(2);
    expect(findMessageRow(rows, 'p2')).toBe(2);
    expect(findMessageRow(rows, 'p3')).toBe(2);
    expect(findMessageRow(rows, 'm4')).toBe(3);
    expect(findMessageRow(rows, 'no-existe')).toBe(-1);
    expect(rowContainsMessage(rows[0], 'm1')).toBe(false);
    expect(rowContainsMessage(undefined, 'm1')).toBe(false);
  });

  test('centra la fila sin salirse del rango de scroll', () => {
    expect(centeredScrollTop(1000, 100, 600, 5000)).toBe(750);
    expect(centeredScrollTop(0, 50, 600, 5000)).toBe(0);
    expect(centeredScrollTop(4900, 100, 600, 4950)).toBe(4650);
    expect(centeredScrollTop(6000, 100, 600, 4950)).toBe(4950);
    expect(centeredScrollTop(100, 50, 600, -20)).toBe(0);
    expect(JUMP_HIGHLIGHT_MS).toBe(1500);
    expect(JUMP_NOTICE_MS).toBeGreaterThan(1500);
  });

  test('el bus reparte la petición y deja de avisar al desuscribirse', () => {
    const seen: string[] = [];
    const off = onMessageJump((id) => seen.push(id));
    requestMessageJump('p2');
    off();
    requestMessageJump('m4');
    expect(seen).toEqual(['p2']);
  });

  test('la cita de burbuja es un botón accesible y el editor enfoca y cancela con Esc', () => {
    const quoted = source('../../src/components/whatsapp/conversation/QuotedPreview.svelte');
    const composer = source('../../src/components/whatsapp/conversation/Composer.svelte');
    const list = source('../../src/components/whatsapp/conversation/MessageList.svelte');
    const feedback = source('../../src/scripts/conversation-jump-feedback.svelte.ts');
    expect(quoted).toContain('aria-label="Ir al mensaje citado"');
    expect(quoted).toContain('requestMessageJump(quotedId)');
    expect(quoted).not.toContain('backdrop-filter');
    expect(composer).toContain('message={reply}');
    expect(composer).toContain('const end = area.value.length');
    expect(composer).toContain('handleEscapeKey');
    expect(composer).toContain('cancelReply()');
    expect(list).toContain('onMessageJump');
    expect(list).toContain('prefers-reduced-motion: reduce');
    expect(feedback).toContain('El mensaje original no está cargado');
  });
});
