import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  buildGalleryFolders,
  buildGalleryRows,
  columnsForWidth,
  computeGalleryWindow,
  filterGallery,
  groupByMonth,
  monthKey,
  GALLERY_DOC_ROW_HEIGHT,
  GALLERY_MONTH_ROW_HEIGHT,
  GALLERY_ROW_HEIGHT,
} from '../../src/scripts/media-logic';
import {
  formatFileSize,
  formatMediaTime,
  mediaBreakdown,
  messageCategory,
  messagePreviewText,
} from '../../src/scripts/media-format';
import {
  buildStarredFilters,
  filterStarred,
  starredTarget,
} from '../../src/scripts/starred-logic';

const NOW = Math.floor(new Date(2026, 11, 21, 16, 0, 0).getTime() / 1000);

function msg(overrides: Partial<Message> & { id: string }): Message {
  return {
    chat_jid: '34600000001@s.whatsapp.net',
    sender_jid: '34600000001@s.whatsapp.net',
    sender_name: 'Sofía Martínez',
    from_me: false,
    timestamp: NOW,
    kind: 'image',
    text: null,
    caption: null,
    media: {
      mime: 'image/jpeg',
      size: 2_400_000,
      duration_s: 0,
      file_name: 'foto.jpg',
      has_thumb: true,
    },
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

const CHATS = {
  '34600000001@s.whatsapp.net': { name: 'Sofía Martínez', kind: 'direct' as const },
  '120363000000000006@g.us': { name: 'Viaje Costa Brava', kind: 'group' as const },
};

const items: Message[] = [
  msg({ id: 'img-dec', timestamp: NOW - 60, caption: 'Atardecer en la cala' }),
  msg({
    id: 'vid-dec',
    chat_jid: '120363000000000006@g.us',
    sender_name: 'Mateo Rivera',
    kind: 'video',
    timestamp: NOW - 3600,
    media: { mime: 'video/mp4', size: 8_000_000, duration_s: 42, file_name: 'playa.mp4', has_thumb: true },
  }),
  msg({
    id: 'doc-dec',
    kind: 'document',
    timestamp: NOW - 7200,
    caption: 'Itinerario',
    media: { mime: 'application/pdf', size: 2_500_000, duration_s: 0, file_name: 'Itinerario.pdf', has_thumb: false },
  }),
  msg({
    id: 'link-dec',
    kind: 'text',
    timestamp: NOW - 86_400 - 3600,
    text: 'https://maps.example.com/cala',
    media: null,
  }),
  msg({ id: 'img-nov', timestamp: NOW - 86_400 * 25 }),
  msg({
    id: 'doc-nov',
    kind: 'document',
    timestamp: NOW - 86_400 * 30,
    media: { mime: 'application/pdf', size: 800_000, duration_s: 0, file_name: 'Reserva.pdf', has_thumb: false },
  }),
  msg({ id: 'text-plain', kind: 'text', text: 'Hola sin enlace', media: null }),
];

describe('agrupación y filtros de Galería', () => {
  test('clasifica imágenes, vídeos, documentos, enlaces y textos normales', () => {
    expect(messageCategory(items[0]!)).toBe('image');
    expect(messageCategory(items[1]!)).toBe('video');
    expect(messageCategory(items[2]!)).toBe('document');
    expect(messageCategory(items[3]!)).toBe('link');
    expect(messageCategory(items[6]!)).toBeNull();
  });

  test('agrupa por mes natural y ordena de más reciente a más antiguo', () => {
    const groups = groupByMonth(items.slice(0, 6));
    expect(groups.map((group) => group.label)).toEqual(['Diciembre 2026', 'Noviembre 2026']);
    expect(groups[0]!.messages.map((message) => message.id)).toEqual([
      'img-dec',
      'vid-dec',
      'doc-dec',
      'link-dec',
    ]);
    expect(groups[1]!.messages.map((message) => message.id)).toEqual(['img-nov', 'doc-nov']);
    expect(groups[0]!.meta).toBe('1 foto · 1 vídeo · 1 documento · 1 enlace');
    expect(monthKey(items[0]!.timestamp)).toBe('2026-12');
  });

  test('solo fotos usa el resumen «N fotos HD»', () => {
    const groups = groupByMonth([items[0]!]);
    expect(groups[0]!.meta).toBe('1 foto HD');
  });

  test('filtra por tipo, carpeta y búsqueda sin acentos', () => {
    expect(filterGallery(items, { filter: 'all', chatJid: null, query: '' }, CHATS)).toHaveLength(6);
    expect(
      filterGallery(items, { filter: 'image', chatJid: null, query: '' }, CHATS).map((m) => m.id),
    ).toEqual(['img-dec', 'img-nov']);
    expect(
      filterGallery(items, { filter: 'video', chatJid: null, query: '' }, CHATS).map((m) => m.id),
    ).toEqual(['vid-dec']);
    expect(
      filterGallery(items, { filter: 'document', chatJid: null, query: '' }, CHATS).map((m) => m.id),
    ).toEqual(['doc-dec', 'doc-nov']);
    expect(
      filterGallery(items, { filter: 'link', chatJid: null, query: '' }, CHATS).map((m) => m.id),
    ).toEqual(['link-dec']);
    expect(
      filterGallery(
        items,
        { filter: 'all', chatJid: '120363000000000006@g.us', query: '' },
        CHATS,
      ).map((m) => m.id),
    ).toEqual(['vid-dec']);
    expect(
      filterGallery(items, { filter: 'all', chatJid: null, query: 'reserva' }, CHATS).map((m) => m.id),
    ).toEqual(['doc-nov']);
    expect(
      filterGallery(items, { filter: 'all', chatJid: null, query: 'CALÁ' }, CHATS).map((m) => m.id),
    ).toEqual(['img-dec', 'link-dec']);
  });

  test('construye carpetas con resumen por conversación', () => {
    const folders = buildGalleryFolders(items, CHATS);
    expect(folders[0]).toMatchObject({
      chatJid: null,
      name: 'Todos los chats',
      count: 6,
      summary: '6 archivos compartidos',
    });
    const viaje = folders.find((folder) => folder.chatJid === '120363000000000006@g.us');
    expect(viaje).toMatchObject({ name: 'Viaje Costa Brava', count: 1, summary: '1 vídeo' });
    expect(mediaBreakdown([items[0]!, items[1]!, items[2]!])).toBe(
      '1 foto · 1 vídeo · 1 documento',
    );
  });

  test('construye filas virtuales con meses, rejilla y documentos', () => {
    const rows = buildGalleryRows(items.slice(0, 6), 2);
    expect(rows.map((row) => row.kind)).toEqual([
      'month',
      'grid',
      'grid',
      'month',
      'grid',
      'docs-header',
      'docs',
    ]);
    expect(rows[0]).toMatchObject({ label: 'Diciembre 2026', height: GALLERY_MONTH_ROW_HEIGHT });
    expect(rows[1]).toMatchObject({ height: GALLERY_ROW_HEIGHT });
    expect(rows.at(-1)).toMatchObject({ height: GALLERY_DOC_ROW_HEIGHT });
    expect(columnsForWidth(780)).toBe(4);
    expect(columnsForWidth(300)).toBe(2);
  });

  test('ventana virtual respeta huecos, solape y filas visibles', () => {
    const rows = [
      { height: 100 },
      { height: 200 },
      { height: 100 },
      { height: 150 },
      { height: 100 },
    ];
    const win = computeGalleryWindow(rows, 180, 150, 50);
    expect(win).toEqual({ start: 1, end: 3, offsetTop: 100, totalHeight: 650 });
    const scrolled = computeGalleryWindow(rows, 500, 100, 0);
    expect(scrolled).toEqual({ start: 3, end: 5, offsetTop: 400, totalHeight: 650 });
    expect(computeGalleryWindow([], 0, 400)).toEqual({
      start: 0,
      end: 0,
      offsetTop: 0,
      totalHeight: 0,
    });
  });

  test('formatea hora y tamaño de archivo en español', () => {
    expect(formatMediaTime(NOW - 1800, NOW)).toBe('Hoy · 15:30');
    expect(formatMediaTime(NOW - 86_400 - 3600, NOW)).toBe('Ayer · 15:00');
    expect(formatMediaTime(Math.floor(new Date(2026, 11, 18, 12, 18).getTime() / 1000), NOW)).toBe(
      '18 dic · 12:18',
    );
    expect(formatFileSize(2_516_582)).toBe('2,4 MB');
    expect(formatFileSize(911_360)).toBe('890 KB');
  });
});

describe('lógica de Mensajes destacados', () => {
  const starred = [
    msg({ id: 'a', timestamp: NOW - 10, caption: 'Mira estas fotos', starred: true }),
    msg({ id: 'b', timestamp: NOW - 20, kind: 'text', text: 'Código de reserva CB-4920', media: null, sender_jid: 'mateo', sender_name: 'Mateo Rivera', starred: true }),
    msg({ id: 'c', timestamp: NOW - 30, kind: 'text', text: 'Café a las seis', media: null, starred: true }),
    msg({ id: 'd', timestamp: NOW - 40, kind: 'text', text: 'Enlace al mapa', media: null, starred: true }),
  ];

  test('filtros por remitente y búsqueda ordenados por fecha', () => {
    expect(filterStarred(starred, { senderJid: null, query: '' }).map((m) => m.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(filterStarred(starred, { senderJid: 'mateo', query: '' })).toHaveLength(1);
    expect(filterStarred(starred, { senderJid: null, query: 'código' }).map((m) => m.id)).toEqual([
      'b',
    ]);
  });

  test('lista de filtros con conteos y plurales', () => {
    const filters = buildStarredFilters(starred);
    expect(filters[0]).toEqual({
      senderJid: null,
      name: 'Todos los destacados',
      count: 4,
      summary: '4 mensajes guardados',
    });
    expect(filters.find((filter) => filter.senderJid === 'mateo')).toMatchObject({
      name: 'Mateo Rivera',
      count: 1,
      summary: '1 mensaje destacado',
    });
  });

  test('destino legible y vista previa de texto', () => {
    expect(starredTarget(starred[0]!, CHATS)).toBe('→ Tú');
    expect(starredTarget(msg({ id: 'x', from_me: true }), CHATS)).toBe('→ Sofía Martínez');
    expect(messagePreviewText(starred[0]!)).toBe('Mira estas fotos');
    expect(messagePreviewText(msg({ id: 'doc', kind: 'document', caption: null }))).toBe('foto.jpg');
  });
});
