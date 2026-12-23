import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message } from '../../src/types/wa';
import {
  buildGalleryFolders,
  buildGalleryRows,
  filterGallery,
} from '../../src/scripts/media-logic';
import {
  formatGroupMeta,
  mediaBreakdown,
} from '../../src/scripts/media-format';
import { buildStarredFilters } from '../../src/scripts/starred-logic';

const NOW = Math.floor(new Date(2026, 11, 21, 16, 0, 0).getTime() / 1000);

function item(overrides: Partial<Message> & { id: string }): Message {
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
      size: 1200,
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

describe('contadores parciales mientras queda por cargar', () => {
  const messages = [
    item({ id: 'a', timestamp: NOW }),
    item({ id: 'b', timestamp: NOW - 60 }),
    item({ id: 'c', chat_jid: 'otro', kind: 'video', timestamp: NOW - 86_400 * 30 }),
  ];

  test('marcan con + los totales y desgloses cuando quedan páginas', () => {
    expect(mediaBreakdown(messages, true)).toBe('2+ fotos · 1+ vídeo');
    expect(formatGroupMeta(messages.slice(0, 2), true)).toBe('2+ fotos HD');
    const folders = buildGalleryFolders(messages, {}, { partial: true });
    expect(folders[0]).toMatchObject({ count: 3, summary: '3+ archivos compartidos' });
    expect(folders.find((folder) => folder.chatJid === 'otro')?.summary).toBe('1+ vídeo');
    const rows = buildGalleryRows(messages, 2, { partial: true });
    expect(rows.find((row) => row.kind === 'month' && row.label === 'Diciembre 2026')).toMatchObject({
      meta: '2 fotos HD',
    });
    expect(rows.find((row) => row.kind === 'month' && row.label === 'Noviembre 2026')).toMatchObject({
      meta: '1+ vídeo',
    });
    expect(buildStarredFilters(messages, true)[0]).toMatchObject({
      summary: '3+ mensajes guardados',
    });
  });

  test('sin parcial conservan los textos exactos de siempre', () => {
    expect(mediaBreakdown(messages)).toBe('2 fotos · 1 vídeo');
    expect(formatGroupMeta(messages.slice(0, 2))).toBe('2 fotos HD');
    expect(buildGalleryFolders(messages, {})[0]).toMatchObject({
      count: 3,
      summary: '3 archivos compartidos',
    });
    expect(buildGalleryFolders(messages, {})[0]?.summary).not.toContain('+');
    expect(buildStarredFilters(messages)[0]?.summary).not.toContain('+');
    expect(filterGallery(messages, { filter: 'all', chatJid: null, query: '' })).toHaveLength(3);
  });

  test('la interfaz muestra Cargando más…, Reintentar, estados vacíos y fotos de contacto', () => {
    const panel = readFileSync('src/components/whatsapp/gallery/GalleryMediaPanel.svelte', 'utf8');
    const gallery = readFileSync('src/components/whatsapp/gallery/GalleryView.svelte', 'utf8');
    const folders = readFileSync('src/components/whatsapp/gallery/GalleryFolders.svelte', 'utf8');
    const starred = readFileSync('src/components/whatsapp/starred/StarredView.svelte', 'utf8');
    const calls = readFileSync('src/components/whatsapp/calls/CallsListPane.svelte', 'utf8');
    const detail = readFileSync('src/components/whatsapp/calls/CallDetail.svelte', 'utf8');
    const avatar = readFileSync('src/components/whatsapp/calls/CallAvatar.svelte', 'utf8');
    expect(panel).toContain('Cargando más…');
    expect(panel).toContain('Reintentar');
    expect(panel).toContain('content-visibility');
    expect(gallery).toContain('loadGalleryPage');
    expect(gallery).toContain('MediaPager');
    expect(starred).toContain('Aún no tienes mensajes destacados');
    expect(starred).toContain('Más opciones');
    expect(starred).toContain('Destacar');
    expect(starred).toContain('name="star"');
    expect(folders).toContain('FolderAvatar');
    expect(calls).toContain('CallAvatar');
    expect(detail).toContain('CallAvatar');
    expect(avatar).toContain('loadChatAvatar');
    expect(avatar).toContain('initialsFor');
  });
});
