import { describe, expect, test } from 'bun:test';
import {
  CHAT_OVERSCAN,
  CHAT_ROW_HEIGHT,
  computeVirtualWindow,
  paintedIndex,
} from '../../src/scripts/chats-logic';

describe('fila enfocada en Archivados virtualizado', () => {
  test('con la lista desplazada el índice absoluto apunta a la fila pintada', () => {
    const win = computeVirtualWindow({
      scrollTop: 20 * CHAT_ROW_HEIGHT,
      viewportHeight: CHAT_ROW_HEIGHT * 6,
      count: 40,
      overscan: CHAT_OVERSCAN,
    });
    expect(win.start).toBeGreaterThan(0);
    expect(paintedIndex(25, win)).toBe(25);
    expect(paintedIndex(win.start, win)).toBe(win.start);
    expect(paintedIndex(win.end, win)).toBeNull();
    expect(paintedIndex(win.start - 1, win)).toBeNull();
    expect(paintedIndex(-1, win)).toBeNull();
  });
});
