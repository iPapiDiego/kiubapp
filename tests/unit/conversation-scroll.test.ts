import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  estimateMessageHeight,
  pickScrollAnchor,
  resolveAnchoredScrollTop,
} from '../../src/scripts/conversation-logic';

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

const photo = (id: string, overrides: Partial<Message> = {}) =>
  msg(id, {
    kind: 'image',
    text: null,
    media: {
      mime: 'image/jpeg',
      size: 1000,
      duration_s: 0,
      file_name: 'foto.jpg',
      has_thumb: true,
    },
    ...overrides,
  });

const WIDTH = 800;

describe('estimación de alturas de filas', () => {
  test('texto corto y largo crecen por líneas reales', () => {
    const short = estimateMessageHeight(msg('Hola'), { width: WIDTH });
    expect(short).toBe(70);
    const long = estimateMessageHeight(msg('a'.repeat(300)), { width: WIDTH });
    expect(long).toBeGreaterThan(short);
    expect(long).toBe(70 + 4 * 20);
    const multiline = estimateMessageHeight(msg('uno\ndos\ntres'), { width: WIDTH });
    expect(multiline).toBe(70 + 2 * 20);
    const quote = estimateMessageHeight(
      msg('Respuesta', { quoted: { id: 'q', sender_name: 'Sofía', preview: 'Hola' } }),
      { width: WIDTH },
    );
    expect(quote).toBe(short + 44);
  });

  test('fotos, grupos de fotos, voz, stickers y documentos', () => {
    const single = estimateMessageHeight(photo('p1'), { width: WIDTH });
    expect(single).toBe(266);
    expect(estimateMessageHeight(photo('p1', { caption: 'Hola' }), { width: WIDTH })).toBe(270);

    const group2 = [photo('g1'), photo('g2')];
    const group4 = [...group2, photo('g3'), photo('g4')];
    const h2 = estimateMessageHeight(group2[1]!, { group: group2, width: WIDTH });
    const h4 = estimateMessageHeight(group4[3]!, { group: group4, width: WIDTH });
    expect(h2).toBeCloseTo(178.125, 2);
    expect(h4).toBeCloseTo(314.25, 2);
    expect(h4).toBeGreaterThan(h2);

    const voice = estimateMessageHeight(
      msg('v', {
        kind: 'voice',
        text: null,
        media: {
          mime: 'audio/ogg',
          size: 1000,
          duration_s: 8,
          file_name: 'voz.ogg',
          has_thumb: false,
        },
      }),
      { width: WIDTH },
    );
    expect(voice).toBe(66);

    const sticker = estimateMessageHeight(
      msg('s', {
        kind: 'sticker',
        text: null,
        media: {
          mime: 'image/webp',
          size: 1000,
          duration_s: 0,
          file_name: 'sticker.webp',
          has_thumb: false,
        },
      }),
      { width: WIDTH },
    );
    expect(sticker).toBe(200);

    const doc = estimateMessageHeight(
      msg('d', {
        kind: 'document',
        text: null,
        media: {
          mime: 'application/pdf',
          size: 1000,
          duration_s: 0,
          file_name: 'doc.pdf',
          has_thumb: false,
        },
      }),
      { width: WIDTH },
    );
    expect(doc).toBe(140);

    const unavailable = estimateMessageHeight(photo('u', { media: null }), { width: WIDTH });
    expect(unavailable).toBe(96);
  });
});

describe('anclaje de scroll al anteponer o medir filas', () => {
  const keys = ['a', 'b', 'c'];
  const offsets = [0, 100, 200];

  test('elige la fila visible en el borde superior', () => {
    expect(pickScrollAnchor([], [], 0)).toBeNull();
    expect(pickScrollAnchor(keys, offsets, 0)).toEqual({ key: 'a', offset: 0 });
    expect(pickScrollAnchor(keys, offsets, 130)).toEqual({ key: 'b', offset: -30 });
    expect(pickScrollAnchor(keys, offsets, 100)).toEqual({ key: 'b', offset: 0 });
  });

  test('compensa al anteponer filas arriba del ancla', () => {
    const anchor = pickScrollAnchor(keys, offsets, 130)!;
    const nextKeys = ['x', ...keys];
    const nextOffsets = [0, 240, 340, 440];
    expect(resolveAnchoredScrollTop(nextKeys, nextOffsets, anchor, 2000)).toBe(370);
  });

  test('compensa solo cuando cambia una altura por encima del ancla', () => {
    const anchor = pickScrollAnchor(keys, offsets, 130)!;
    const above = resolveAnchoredScrollTop(keys, [0, 160, 260], anchor, 2000);
    expect(above).toBe(190);
    const below = resolveAnchoredScrollTop(keys, [0, 100, 250], anchor, 2000);
    expect(below).toBe(130);
  });

  test('limita al rango válido y tolera anclas desaparecidas', () => {
    const anchor = pickScrollAnchor(keys, offsets, 10)!;
    expect(resolveAnchoredScrollTop(keys, [0, 100, 200], anchor, 2000)).toBe(10);
    expect(resolveAnchoredScrollTop(['x'], [0], anchor, 2000)).toBeNull();
    const lower = { key: 'a', offset: 50 };
    expect(resolveAnchoredScrollTop(keys, [0, 100, 200], lower, 2000)).toBe(0);
    const upper = { key: 'a', offset: -500 };
    expect(resolveAnchoredScrollTop(keys, [0, 100, 200], upper, 120)).toBe(120);
  });
});
