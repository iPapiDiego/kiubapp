/** Paso 4: SPLIT_WRITE=false, el panel derecho no acepta archivos. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  attachment, bus, emit, reset, split, wait, type Mounted,
} from '../two-panes-ui/panes';

afterEach(reset);
const overlay = (p: Mounted) => p.shown('DropOverlay').length;

describe('3e-4 · SPLIT_WRITE desactivado', () => {
  test('arrastrar sobre el derecho no muestra capa ni lo activa como destino', async () => {
    const { left, right } = await split();
    expect(bus.activePanel()).toBe('right');
    emit('wa://drag-state', { active: true, x: 1000, y: 300 });
    await wait(30);
    expect(overlay(right)).toBe(0);
    expect(overlay(left)).toBe(0);
    expect(bus.activePanel()).toBe('right');
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait(30);
    expect(overlay(left)).toBe(1);
    expect(overlay(right)).toBe(0);
    expect(bus.activePanel()).toBe('left');
    emit('wa://files-dropped', {
      files: [attachment('lote-a')], chatJid: 'b', rejected: [], selected: 1,
    });
    await wait(30);
    expect(right.props('Composer')).toBeNull();
    expect(left.props('Composer').droppedFiles).toHaveLength(0);
    emit('wa://drag-state', { active: false });
    await wait();
    expect(overlay(left)).toBe(0);
  });
});
