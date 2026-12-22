import { describe, expect, test } from 'bun:test';
import { formatFileSize, planAttachmentSend } from '../../src/scripts/attachment-send';
import type { Attachment } from '../../src/types/wa';

const file = (index: number, kind: Attachment['kind']): Attachment => ({
  batchId: 'demo', index, name: `demo-${index}`, kind, size: 1024, preview: null,
});
const plan = (files: Attachment[], text: string) => {
  const result = planAttachmentSend(files, text);
  return {
    items: result.items.map((item) => [item.file.index, item.caption]),
    trailingText: result.trailingText,
  };
};

describe('planAttachmentSend (A3)', () => {
  test('foto con texto: el texto es su pie', () => {
    expect(plan([file(0, 'image')], 'hola')).toEqual({ items: [[0, 'hola']], trailingText: null });
  });
  test('varias fotos: pie solo en la primera y en orden', () => {
    expect(plan([file(0, 'image'), file(1, 'image'), file(2, 'image')], 'hola'))
      .toEqual({ items: [[0, 'hola'], [1, null], [2, null]], trailingText: null });
  });
  test('audio con texto: mensaje aparte', () => {
    expect(plan([file(0, 'audio')], 'hola')).toEqual({ items: [[0, null]], trailingText: 'hola' });
  });
  test('solo audios: el texto sale una vez', () => {
    expect(plan([file(0, 'audio'), file(1, 'audio')], 'hola'))
      .toEqual({ items: [[0, null], [1, null]], trailingText: 'hola' });
  });
  test('audio y foto: el pie va en la foto', () => {
    expect(plan([file(0, 'audio'), file(1, 'image')], 'hola'))
      .toEqual({ items: [[0, null], [1, 'hola']], trailingText: null });
  });
  test('video y documento admiten pie', () => {
    expect(plan([file(0, 'video')], 'hola')).toEqual({ items: [[0, 'hola']], trailingText: null });
    expect(plan([file(0, 'document')], 'hola')).toEqual({ items: [[0, 'hola']], trailingText: null });
  });
  test('solo texto: no se pierde', () => {
    expect(plan([], 'hola')).toEqual({ items: [], trailingText: 'hola' });
  });
  test('texto en blanco: ni pie ni mensaje aparte', () => {
    expect(plan([file(0, 'image')], '  \n ')).toEqual({ items: [[0, null]], trailingText: null });
    expect(plan([file(0, 'audio')], '   ')).toEqual({ items: [[0, null]], trailingText: null });
    expect(plan([], '  ')).toEqual({ items: [], trailingText: null });
  });
  test('sin archivos ni texto', () => {
    expect(plan([], '')).toEqual({ items: [], trailingText: null });
  });
});

describe('formatFileSize', () => {
  // El contrato fija el formato; la base 1024 es la convención ya usada en el proyecto.
  test('KB sin decimales', () => {
    expect(formatFileSize(820 * 1024)).toBe('820 KB');
  });
  test('MB con coma decimal', () => {
    expect(formatFileSize(Math.round(1.4 * 1024 * 1024))).toBe('1,4 MB');
  });
});
