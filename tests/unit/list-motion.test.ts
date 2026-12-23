import { describe, expect, test } from 'bun:test';
import { planRowMoves, sectionEnter, type ListSnapshot } from '../../src/scripts/list-motion';

function snap(ids: string[], extra: Partial<ListSnapshot> & { news?: string[] } = {}): ListSnapshot {
  const { news = [], ...rest } = extra;
  return {
    ids,
    stamps: new Map(ids.map((id) => [id, news.includes(id) ? 2 : 1])),
    start: 0,
    end: 4,
    context: 'all',
    ...rest,
  };
}

const before = snap(['a', 'b', 'c', 'd', 'e', 'f']);

describe('planRowMoves', () => {
  test('sube la fila con mensaje y baja las desplazadas, una fila como máximo', () => {
    const next = snap(['c', 'a', 'b', 'd', 'e', 'f'], { news: ['c'] });
    expect(planRowMoves(before, next, 1000)).toEqual([
      { jid: 'c', rows: 1, enter: false },
      { jid: 'a', rows: -1, enter: false },
      { jid: 'b', rows: -1, enter: false },
    ]);
  });

  test('una fila que sube desde fuera de la ventana entra con fundido', () => {
    const next = snap(['f', 'a', 'b', 'c', 'd', 'e'], { news: ['f'] });
    expect(planRowMoves(before, next, 1000)[0]).toEqual({ jid: 'f', rows: 1, enter: true });
  });

  test('no anima una fila reciclada que baja', () => {
    const prev = snap(['a', 'b', 'c', 'd', 'e', 'f'], { start: 4, end: 6 });
    const next = snap(['e', 'a', 'b', 'c', 'd', 'f'], { start: 1, end: 3, news: ['e'] });
    expect(planRowMoves(prev, next, 1000)).toEqual([]);
  });

  test('no anima la carga inicial', () => {
    expect(planRowMoves(null, before, 1000)).toEqual([]);
    expect(planRowMoves(snap([]), before, 1000)).toEqual([]);
  });

  test('no anima ráfagas de sincronización', () => {
    const many = snap(['d', 'c', 'b', 'a', 'e', 'f'], { news: ['a', 'b', 'c', 'd'] });
    expect(planRowMoves(before, many, 1000)).toEqual([]);
    const next = snap(['b', 'a', 'c', 'd', 'e', 'f'], { news: ['b'] });
    expect(planRowMoves(before, next, 100)).toEqual([]);
  });

  test('no anima al cambiar de filtro, búsqueda o tamaño de texto', () => {
    const next = snap(['b', 'a'], { context: 'unread' });
    expect(planRowMoves(before, next, 1000)).toEqual([]);
  });

  test('solo mira la ventana pintada', () => {
    const next = snap(['a', 'b', 'c', 'd', 'f', 'e'], { news: ['f'] });
    expect(planRowMoves(before, next, 1000)).toEqual([]);
  });
});

describe('sectionEnter', () => {
  test('solo anima un cambio entre secciones ya visibles', () => {
    expect(sectionEnter(null, 'chats')).toBeNull();
    expect(sectionEnter('chats', 'chats')).toBeNull();
    expect(sectionEnter('chats', null)).toBeNull();
    expect(sectionEnter('chats', 'calls')).toBe('calls');
  });
});
