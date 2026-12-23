import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Chat } from '../../src/types/wa';
import {
  applyChatsView,
  chatFilterCounts,
  computeVirtualWindow,
  formatChatTime,
  formatUnread,
  initialsFor,
  matchesSearch,
  normalizeSearch,
  removeChat,
  sortChats,
  upsertChat,
} from '../../src/scripts/chats-logic';

function chat(overrides: Partial<Chat> & { jid: string; name: string }): Chat {
  return {
    kind: 'direct',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    ...overrides,
  };
}

function last(timestamp: number, preview = 'hola'): Chat['last'] {
  return { preview, from_me: false, timestamp, status: null };
}

const view = { filter: 'all' as const, query: '', archived: false };

describe('ordenación y filtros de chats', () => {
  test('fijados primero y luego por último mensaje más reciente', () => {
    const list = [
      chat({ jid: 'a', name: 'Sin mensajes' }),
      chat({ jid: 'b', name: 'Antiguo', last: last(100) }),
      chat({ jid: 'c', name: 'Fijado viejo', pinned: true, last: last(50) }),
      chat({ jid: 'd', name: 'Reciente', last: last(500) }),
      chat({ jid: 'e', name: 'Fijado nuevo', pinned: true, last: last(300) }),
    ];
    expect(sortChats(list).map((item) => item.jid)).toEqual(['e', 'c', 'd', 'b', 'a']);
  });

  test('filtros de no leídos, favoritos y grupos respetan archivados', () => {
    const list = [
      chat({ jid: 'a', name: 'Uno', unread: 2 }),
      chat({ jid: 'b', name: 'Dos', favorite: true }),
      chat({ jid: 'c', name: 'Grupo', kind: 'group' }),
      chat({ jid: 'd', name: 'Archivado', archived: true }),
    ];
    expect(applyChatsView(list, { ...view, filter: 'unread' }).map((c) => c.jid)).toEqual(['a']);
    expect(applyChatsView(list, { ...view, filter: 'favorites' }).map((c) => c.jid)).toEqual(['b']);
    expect(applyChatsView(list, { ...view, filter: 'groups' }).map((c) => c.jid)).toEqual(['c']);
    expect(applyChatsView(list, { ...view, archived: true }).map((c) => c.jid)).toEqual(['d']);
    expect(chatFilterCounts(list)).toEqual({ all: 3, unread: 1, favorites: 1, groups: 1 });
  });

  test('upsert mueve el chat al inicio y lo saca si deja de cumplir el filtro', () => {
    const list = [
      chat({ jid: 'a', name: 'Uno', last: last(100) }),
      chat({ jid: 'b', name: 'Dos', last: last(200) }),
    ];
    const updated = chat({ jid: 'a', name: 'Uno', unread: 3, last: last(300) });
    expect(upsertChat(list, updated).map((c) => c.jid)).toEqual(['a', 'b']);
    const unreadView = { ...view, filter: 'unread' as const };
    expect(upsertChat([updated], updated, unreadView)).toHaveLength(1);
    const read = { ...updated, unread: 0 };
    expect(upsertChat([updated], read, unreadView)).toHaveLength(0);
    expect(removeChat(list, 'b').map((c) => c.jid)).toEqual(['a']);
  });
});

describe('búsqueda sin acentos', () => {
  test('normaliza mayúsculas, tildes y diacríticos', () => {
    expect(normalizeSearch('  Sofía   GÓMEZ ')).toBe('sofia gomez');
    expect(normalizeSearch('Niño')).toBe('nino');
    expect(matchesSearch(chat({ jid: 'x', name: 'Sofía Martínez' }), 'sofia')).toBe(true);
    expect(matchesSearch(chat({ jid: 'x', name: 'Sofía Martínez' }), 'GOMEZ')).toBe(false);
    expect(matchesSearch(chat({ jid: 'x', name: 'José Gómez' }), 'gomez')).toBe(true);
    expect(matchesSearch(chat({ jid: 'x', name: 'Árbol Niño' }), 'arbol nino')).toBe(true);
    expect(matchesSearch(chat({ jid: 'x', name: 'Sofía' }), '')).toBe(true);
  });
});

describe('tiempo relativo y utilidades', () => {
  const now = Math.floor(new Date(2026, 11, 21, 15, 0, 0).getTime() / 1000);
  const at = (year: number, month: number, day: number, hour = 10, minute = 0) =>
    Math.floor(new Date(year, month, day, hour, minute, 0).getTime() / 1000);

  test('hoy muestra HH:MM, ayer «Ayer» y el resto día y mes', () => {
    expect(formatChatTime(at(2026, 11, 21, 14, 32), now)).toBe('14:32');
    expect(formatChatTime(at(2026, 11, 20, 21, 15), now)).toBe('Ayer');
    expect(formatChatTime(at(2026, 11, 4), now)).toBe('4 dic');
    expect(formatChatTime(at(2025, 11, 28), now)).toBe('28 dic 2025');
    expect(formatChatTime(0, now)).toBe('');
  });

  test('iniciales, tope de no leídos y contadores', () => {
    expect(initialsFor('Sofía Martínez')).toBe('SM');
    expect(initialsFor('Familia')).toBe('FA');
    expect(formatUnread(4)).toBe('4');
    expect(formatUnread(150)).toBe('99+');
  });
});

describe('ventana virtual', () => {
  test('calcula inicio, fin y espaciadores con solape', () => {
    const base = { rowHeight: 76, count: 2000, overscan: 4, viewportHeight: 800 };
    expect(computeVirtualWindow({ ...base, scrollTop: 0 })).toEqual({
      start: 0,
      end: 15,
      offsetTop: 0,
      totalHeight: 152000,
    });
    expect(computeVirtualWindow({ ...base, scrollTop: 1000 })).toEqual({
      start: 9,
      end: 28,
      offsetTop: 684,
      totalHeight: 152000,
    });
  });

  test('no se pasa del total ni falla con listas vacías', () => {
    const bottom = computeVirtualWindow({
      scrollTop: 100000,
      viewportHeight: 800,
      count: 10,
      overscan: 2,
    });
    expect(bottom.end).toBe(10);
    expect(bottom.start).toBe(10);
    expect(bottom.totalHeight).toBe(780);
    expect(
      computeVirtualWindow({ scrollTop: 0, viewportHeight: 800, count: 0 }),
    ).toEqual({ start: 0, end: 0, offsetTop: 0, totalHeight: 0 });
  });
});

describe('fixtures de demo', () => {
  test('contienen 2 000 chats inventados, 40 archivados', () => {
    const raw = readFileSync(new URL('../fixtures/chats.json', import.meta.url), 'utf8');
    const chats = JSON.parse(raw) as Chat[];
    expect(chats).toHaveLength(2000);
    expect(chats.filter((item) => item.archived)).toHaveLength(40);
    expect(new Set(chats.map((item) => item.jid)).size).toBe(2000);
  });
});
