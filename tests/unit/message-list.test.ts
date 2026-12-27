import { afterEach, describe, expect, test } from 'bun:test';
import type { ConversationRow } from '../../src/scripts/conversation-rows';
import { estimateRowHeight } from '../../src/scripts/conversation-rows';
import {
  findRowAtOffset,
  layoutRows,
  measureRowHeights,
  rowKeys,
  virtualWindow,
} from '../../src/scripts/message-list-window';
import { messageRow, resetMessageListTest } from '../fixtures/message-list-harness';

afterEach(() => resetMessageListTest());

describe('ventana virtual de la lista', () => {
  test('reserva offsets acumulados y alto total', () => {
    expect(layoutRows([100, 40, 60])).toEqual({ out: [0, 100, 140], total: 200 });
    expect(layoutRows([])).toEqual({ out: [], total: 0 });
  });

  test('la búsqueda binaria devuelve la fila del borde y respeta los extremos', () => {
    const offsets = [0, 100, 200];
    expect(findRowAtOffset(offsets, -10)).toBe(0);
    expect(findRowAtOffset(offsets, 0)).toBe(0);
    expect(findRowAtOffset(offsets, 99)).toBe(0);
    expect(findRowAtOffset(offsets, 100)).toBe(1);
    expect(findRowAtOffset(offsets, 199)).toBe(1);
    expect(findRowAtOffset(offsets, 200)).toBe(2);
    expect(findRowAtOffset(offsets, 999)).toBe(2);
  });

  test('mide cada fila con su altura guardada o con la estimación', () => {
    const day: ConversationRow = { key: 'day:1', kind: 'day', label: 'Hoy' };
    const typing: ConversationRow = { key: 'typing', kind: 'typing' };
    const plain = messageRow('m1');
    const author = messageRow('m2', 'first');
    const rows = [day, typing, plain, author];
    expect(rowKeys(rows)).toEqual(['day:1', 'typing', 'm1', 'm2']);
    const measured = new Map<string, number>([['m1', 140], ['m2#author', 210]]);
    expect(measureRowHeights(rows, measured, 800, 1)).toEqual([28, 30, 140, 210]);
    const fallback = measureRowHeights(rows, new Map(), 800, 1.25);
    expect(fallback).toEqual(rows.map((row) => estimateRowHeight(row, 800, 1.25)));
    expect(fallback[0]).toBe(28);
    expect(fallback[1]).toBe(30);
    expect(fallback[3]).toBeGreaterThan(fallback[2]!);
  });

  test('sin filas la ventana queda vacía y sin desplazamiento', () => {
    expect(virtualWindow({
      count: 0,
      offsets: [],
      total: 0,
      positioned: true,
      scrollTop: 0,
      viewportHeight: 400,
      overscan: 3,
    })).toEqual({ start: 0, end: 0, baseY: 0 });
  });

  test('sin colocar el scroll pinta desde el final y con overscan acota a los extremos', () => {
    const offsets = [0, 100, 200, 300, 400];
    expect(virtualWindow({
      count: 5,
      offsets,
      total: 500,
      positioned: false,
      scrollTop: 0,
      viewportHeight: 200,
      overscan: 0,
    })).toEqual({ start: 3, end: 5, baseY: 300 });
    expect(virtualWindow({
      count: 5,
      offsets,
      total: 500,
      positioned: true,
      scrollTop: 150,
      viewportHeight: 150,
      overscan: 1,
    })).toEqual({ start: 0, end: 5, baseY: 0 });
    expect(virtualWindow({
      count: 5,
      offsets,
      total: 500,
      positioned: true,
      scrollTop: 450,
      viewportHeight: 100,
      overscan: 2,
    })).toEqual({ start: 2, end: 5, baseY: 200 });
  });
});

