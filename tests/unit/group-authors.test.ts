import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message, WaCall } from '../../src/types/wa';
import { createPhotoQueue } from '../../src/scripts/author-photo';
import { pickScrollAnchor, presenceFromEvent, resolveAnchoredScrollTop, conversationStatusText } from '../../src/scripts/conversation-logic';
import { buildConversationRows, estimateRowHeight, type ConversationRow } from '../../src/scripts/conversation-rows';
import { demoGroupMessages } from '../../src/scripts/demo-group';
import {
  authorColorIndex, authorName, measureKey, presenceAfterMessage, stableAnchor, typingText,
} from '../../src/scripts/group-authors';

const NOW = Math.floor(new Date(2026, 5, 15, 18, 0).getTime() / 1000);
const ANA = '34600000001@s.whatsapp.net';
const LUIS = '34600000002@s.whatsapp.net';
let serial = 0;

function msg(sender: string, extra: Partial<Message> = {}): Message {
  serial += 1;
  return {
    id: `m${serial}`, chat_jid: '123@g.us', sender_jid: sender, sender_name: 'Igual', from_me: false,
    timestamp: NOW - 3000 + serial, kind: 'text', text: 'hola', caption: null, media: null,
    quoted: null, reactions: [], status: null, edited: false, starred: false, ...extra,
  };
}
const authors = (rows: ConversationRow[]) => rows.flatMap((row) => (row.kind === 'message' ? [row.author] : []));
const photo = { mime: 'image/png', size: 1, duration_s: 0, file_name: '', has_thumb: false };

describe('series de autor en grupos', () => {
  test('solo la primera de la serie; decide el JID y no el nombre', () => {
    const rows = buildConversationRows([msg(ANA), msg(ANA), msg(LUIS), msg(ANA)], NOW, false, []);
    expect(authors(rows)).toEqual(['first', 'next', 'first', 'first']);
  });

  test('cortan la serie un mensaje propio, el cambio de día y una llamada', () => {
    const own = buildConversationRows([msg(ANA), msg(ANA, { from_me: true }), msg(ANA)], NOW, false, []);
    expect(authors(own)).toEqual(['first', undefined, 'first']);
    const day = buildConversationRows([msg(ANA, { timestamp: NOW - 90_000 }), msg(ANA)], NOW, false, []);
    expect(authors(day)).toEqual(['first', 'first']);
    const first = msg(ANA);
    const call: WaCall = { id: 'c', chat_jid: '123@g.us', name: '', direction: 'in', kind: 'voice', timestamp: first.timestamp + 50, duration_s: 1 };
    const rows = buildConversationRows([first, msg(ANA, { timestamp: first.timestamp + 100 })], NOW, false, [call]);
    expect(authors(rows)).toEqual(['first', 'first']);
  });

  test('nunca en chats de dos, canales ni mensajes propios', () => {
    for (const chat_jid of [ANA, '9@newsletter', '9@broadcast']) {
      expect(authors(buildConversationRows([msg(ANA, { chat_jid })], NOW, false, []))).toEqual([undefined]);
    }
  });

  test('las fotos de personas distintas no se agrupan', () => {
    const rows = buildConversationRows(
      [ANA, ANA, LUIS, LUIS].map((sender) => msg(sender, { kind: 'image', media: photo })), NOW, false, [],
    );
    const groups = rows.flatMap((row) => (row.kind === 'message' ? [row.group?.map((m) => m.sender_jid)] : []));
    expect(groups).toEqual([[ANA, ANA], [LUIS, LUIS]]);
    expect(authors(rows)).toEqual(['first', 'first']);
  });

  test('la altura estimada cuenta la línea del nombre', () => {
    const rows = buildConversationRows([msg(ANA), msg(ANA)], NOW, false, []);
    const [, first, next] = rows;
    expect(estimateRowHeight(first!, 720) - estimateRowHeight(next!, 720)).toBe(20);
    expect(estimateRowHeight(first!, 720, 1.5) - estimateRowHeight(next!, 720, 1.5)).toBe(28);
    expect(measureKey(first!)).not.toBe(first!.key);
    expect(measureKey(next!)).toBe(next!.key);
  });

  test('cargar mensajes antiguos no mueve lo que se estaba leyendo', () => {
    const offsetsOf = (rows: ConversationRow[]) => {
      let total = 0;
      return rows.map((row) => { const top = total; total += estimateRowHeight(row, 720); return top; });
    };
    const loaded = [msg(ANA, { timestamp: NOW - 100 }), msg(ANA, { timestamp: NOW - 90 })];
    const before = buildConversationRows(loaded, NOW, false, []);
    const offsets = offsetsOf(before);
    const top = 0;
    const anchor = stableAnchor(before, offsets, top, pickScrollAnchor(before.map((r) => r.key), offsets, top))!;
    expect(anchor.key).toBe(loaded[1]!.id);
    const after = buildConversationRows([msg(ANA, { timestamp: NOW - 200 }), ...loaded], NOW, false, []);
    const next = offsetsOf(after);
    const scrollTop = resolveAnchoredScrollTop(after.map((r) => r.key), next, anchor, 10_000)!;
    const index = after.findIndex((r) => r.key === anchor.key);
    expect(next[index]! - scrollTop).toBe(anchor.offset);
  });
});

describe('nombre y color', () => {
  test('nombre guardado, número legible y LID nunca como teléfono', () => {
    expect(authorName({ sender_jid: ANA, sender_name: ' Ana ' })).toBe('Ana');
    expect(authorName({ sender_jid: ANA, sender_name: '  ' })).toBe('+34 600 000 001');
    expect(authorName({ sender_jid: '900000000000001@lid', sender_name: '' })).toBe('Contacto sin nombre');
    expect(authorName({ sender_jid: '900000000000001@lid', sender_name: '+900000000000001' })).toBe('Contacto sin nombre');
  });

  test('el color es fijo por persona y las 6 variantes se usan', () => {
    expect(authorColorIndex(ANA)).toBe(authorColorIndex(ANA));
    const used = new Set(Array.from({ length: 50 }, (_, i) => authorColorIndex(`3460000${i}@s.whatsapp.net`)));
    expect(used.size).toBe(6);
  });

  test('los 7 temas tienen 6 colores con contraste AA sobre la burbuja entrante', () => {
    const read = (path: string) => readFileSync(new URL(`../../src/styles/${path}`, import.meta.url), 'utf8');
    const palette = read('author-colors.css');
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const luminance = (color: number[]) => color.map((c) => c / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const contrast = (a: number[], b: number[]) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    for (const theme of ['light', 'dark', 'macos', 'oled', 'grafito-oscuro', 'cristal-oscuro', 'cristal-puro']) {
      const start = palette.indexOf(`'${theme}'`);
      const rule = palette.slice(start, palette.indexOf('}', start));
      const colors = [...rule.matchAll(/--color-author-\d: (#[0-9a-f]{6})/g)].map((m) => m[1]!);
      expect(colors.length, theme).toBe(6);
      const source = read(`themes/${theme}.css`);
      const token = (name: string) => source.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
      // Cristal puro: blanco 10 % sobre el fondo oscuro de referencia con su velo.
      const bubbles = theme === 'cristal-puro'
        ? [[0x1a, 0x1d, 0x30].map((c) => Math.round(255 * 0.1 + c * 0.55 * 0.9))]
        : [token('theme-glass-bubble-in-c') ?? token('color-surface-container-lowest'),
          token('color-surface-container-highest')].map((hex) => rgb(hex!));
      for (const color of colors) {
        for (const bubble of bubbles) expect(contrast(rgb(color), bubble), `${theme} ${color}`).toBeGreaterThanOrEqual(4.5);
        expect([token('color-error'), token('color-primary')]).not.toContain(color);
      }
    }
  });
});

describe('escribiendo en grupos', () => {
  const ana = { jid: ANA, name: 'Ana Torres' };
  const luis = { jid: LUIS, name: 'Luis' };

  test('textos para una, dos y varias personas', () => {
    expect(typingText([ana])).toBe('Ana está escribiendo…');
    expect(typingText([ana, luis])).toBe('Ana y Luis están escribiendo…');
    expect(typingText([ana, luis, ana])).toBe('3 personas están escribiendo…');
    expect(typingText([{ jid: ANA, name: '+34 600 00 00 01' }])).toBe('+34 600 00 00 01 está escribiendo…');
  });

  test('un mensaje quita solo a su autor; en chats de dos se apaga todo', () => {
    const group = presenceAfterMessage({ typing: true, typing_by: [ana, luis], online: null }, ANA);
    expect(group).toEqual({ typing: true, typing_by: [luis], online: null });
    expect(presenceAfterMessage(group, LUIS).typing).toBe(false);
    expect(presenceAfterMessage({ typing: true, online: true }, ANA)).toEqual({ typing: false, online: true });
  });

  test('la cabecera nombra a quien escribe solo en grupos', () => {
    const event = { jid: '123@g.us', typing: true, online: null, typing_by: [ana] };
    expect(conversationStatusText('group', presenceFromEvent('group', event))).toBe('Ana está escribiendo…');
    expect(conversationStatusText('direct', presenceFromEvent('direct', { ...event, jid: ANA }))).toBe('Escribiendo…');
  });
});

describe('fotos de autores', () => {
  test('una petición por persona, pocas a la vez y sin repetir fallos', async () => {
    let active = 0;
    let peak = 0;
    const calls: string[] = [];
    const queue = createPhotoQueue(async (jid) => {
      calls.push(jid);
      peak = Math.max(peak, ++active);
      await Bun.sleep(1);
      active -= 1;
      return null;
    }, 3, 0);
    const rows = () => Array.from({ length: 500 }, (_, i) => queue.request(`p${i % 50}`, () => {}));
    rows();
    await Bun.sleep(150);
    rows();
    await Bun.sleep(30);
    expect(calls.length).toBe(50);
    expect(peak).toBe(3);
  });

  test('una fila que sale de pantalla antes de tiempo no pide nada', async () => {
    const calls: string[] = [];
    const queue = createPhotoQueue(async (jid) => { calls.push(jid); return null; }, 3, 5);
    queue.request('a', () => {})();
    await Bun.sleep(20);
    expect(calls).toEqual([]);
  });
});

describe('grupo de la demo', () => {
  test('tiene varias personas, un LID y un nombre vacío', () => {
    const messages = demoGroupMessages();
    expect(new Set(messages.filter((m) => !m.from_me).map((m) => m.sender_jid)).size).toBe(5);
    expect(messages.some((m) => m.sender_jid.endsWith('@lid'))).toBe(true);
    expect(messages.some((m) => m.sender_name === '')).toBe(true);
  });
});
