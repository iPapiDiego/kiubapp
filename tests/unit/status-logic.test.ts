import { describe, expect, test } from 'bun:test';
import type { WaStatusGroup } from '../../src/types/wa';
import {
  STATUS_COLORS,
  STATUS_ITEM_MS,
  advanceStatusPosition,
  clampStatusIndex,
  countNewStatuses,
  formatStatusDate,
  validStatusColor,
  splitStatusGroups,
  statusGroupSummary,
  statusPostError,
  statusPreviewDataUrl,
  statusProgress,
  statusReplyError,
  statusTime,
} from '../../src/scripts/status-logic';

const NOW = Math.floor(new Date(2026, 11, 20, 22, 0, 0).getTime() / 1000);
const at = (day: number, hour: number, minute: number): number =>
  Math.floor(new Date(2026, 11, day, hour, minute).getTime() / 1000);
const item = (id: string, timestamp: number, viewed = false, kind: 'image' | 'text' = 'image') => ({
  id,
  kind,
  text: 'hola',
  background: kind === 'text' ? '#006033' : null,
  timestamp,
  viewed,
});
const groups: WaStatusGroup[] = [
  {
    jid: 'a',
    name: 'Sofía Martínez',
    items: [item('a1', NOW - 18 * 60), item('a2', NOW - 19 * 60)],
  },
  { jid: 'b', name: 'Mateo Rivera', items: [item('b1', NOW - 45 * 60, false, 'text')] },
  { jid: 'c', name: 'Valeria Gómez', items: [item('c1', at(20, 10, 20), false, 'text')] },
  { jid: 'd', name: 'Diego Navarro', items: [item('d1', at(19, 21, 5), true, 'text')] },
];

describe('lógica de Estados', () => {
  test('separa recientes y vistos y cuenta nuevos', () => {
    const split = splitStatusGroups(groups);
    expect(split.recent.map((g) => g.name)).toEqual(['Sofía Martínez', 'Mateo Rivera', 'Valeria Gómez']);
    expect(split.viewed.map((g) => g.name)).toEqual(['Diego Navarro']);
    expect(countNewStatuses(groups)).toBe(3);
  });

  test('resúmenes relativos y sufijo de fotos', () => {
    expect(statusGroupSummary(groups[0]!, NOW)).toBe('Hace 18 min · 2 fotos');
    expect(statusGroupSummary(groups[1]!, NOW)).toBe('Hace 45 min');
    expect(statusGroupSummary(groups[2]!, NOW)).toBe('Hoy, 10:20');
    expect(statusGroupSummary(groups[3]!, NOW)).toBe('Ayer, 21:05');
    expect(formatStatusDate(at(18, 14, 14), NOW)).toBe('18 dic, 14:14');
    expect(statusTime(at(20, 14, 14))).toBe('14:14');
  });

  test('progreso, índice y validaciones', () => {
    expect(clampStatusIndex(-2, 3)).toBe(0);
    expect(clampStatusIndex(9, 3)).toBe(2);
    expect(statusProgress(STATUS_ITEM_MS / 2)).toBe(0.5);
    expect(statusProgress(STATUS_ITEM_MS * 2)).toBe(1);
    expect(statusPostError('   ')).not.toBe('');
    expect(statusPostError('x'.repeat(700))).toBe('');
    expect(statusPostError('x'.repeat(701))).not.toBe('');
    expect(statusReplyError('Hola')).toBe('');
    expect(statusReplyError('')).not.toBe('');
    expect(STATUS_COLORS.every(validStatusColor)).toBe(true);
    expect(validStatusColor('#12345')).toBe(false);
  });

  test('preview demo SVG determinista', () => {
    const url = statusPreviewDataUrl(item('a1', NOW));
    expect(url.startsWith('data:image/svg+xml')).toBe(true);
    expect(statusPreviewDataUrl(item('a1', NOW))).toBe(url);
    expect(statusPreviewDataUrl(item('b1', NOW))).not.toBe(url);
    expect(advanceStatusPosition(groups, 'a', 0, 1)).toEqual({ jid: 'a', index: 1, ended: false });
    expect(advanceStatusPosition(groups, 'a', 1, 1)).toEqual({ jid: 'b', index: 0, ended: false });
    expect(advanceStatusPosition(groups, 'd', 0, 1)).toEqual({ jid: 'd', index: 0, ended: true });
  });
});
