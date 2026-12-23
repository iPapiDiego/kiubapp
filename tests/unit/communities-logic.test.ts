import { describe, expect, test } from 'bun:test';
import type { WaCommunity } from '../../src/types/wa';
import {
  announcementPreview,
  announcementTime,
  communityActivityTime,
  communityListSummary,
  communityMeta,
  findAnnouncement,
  groupPreview,
  groupTime,
  latestGroupActivity,
  regularGroups,
  sortCommunities,
} from '../../src/scripts/communities-logic';

const NOW = Math.floor(new Date(2026, 11, 20, 22, 0, 0).getTime() / 1000);
const at = (day: number, hour: number, minute: number): number =>
  Math.floor(new Date(2026, 11, day, hour, minute).getTime() / 1000);
const last = (preview: string, timestamp: number) => ({
  preview,
  from_me: false,
  timestamp,
  status: null,
});
const community = (
  jid: string,
  name: string,
  groups: WaCommunity['groups'],
  members = 18,
): WaCommunity => ({ jid, name, avatar_available: false, groups, member_count: members });

const groups: WaCommunity[] = [
  community('c1', 'Costa Brava 2026', [
    { jid: 'g1', name: 'Avisos', last: last('Sofía: Confirmado el barco', at(20, 14, 10)), is_announcement: true },
    { jid: 'g2', name: 'Calas y rutas', last: last('Sofía: Subí las fotos', at(20, 13, 52)), is_announcement: false },
  ]),
  community('c2', 'Club Running', [
    { jid: 'g3', name: 'Rutas', last: last('Diego: Salida a las 08:00', at(18, 9, 0)), is_announcement: false },
  ], 12),
  community('c3', 'Diseño Producto', [
    { jid: 'g4', name: 'Crítica', last: last('Lucía: Viernes', at(19, 17, 30)), is_announcement: false },
  ], 9),
];

describe('lógica de Comunidades', () => {
  test('ordena por actividad más reciente y calcula última actividad', () => {
    expect(sortCommunities(groups).map((c) => c.name)).toEqual([
      'Costa Brava 2026',
      'Diseño Producto',
      'Club Running',
    ]);
    expect(latestGroupActivity(groups[0]!)).toBe(at(20, 14, 10));
  });

  test('separa avisos fijados y grupos normales', () => {
    expect(findAnnouncement(groups[0]!)?.name).toBe('Avisos');
    expect(findAnnouncement(groups[1]!)).toBeNull();
    expect(regularGroups(groups[0]!).map((g) => g.name)).toEqual(['Calas y rutas']);
  });

  test('metadatos, resúmenes y horas', () => {
    expect(communityMeta(groups[0]!)).toBe('Comunidad · 18 participantes · 2 grupos');
    expect(communityListSummary(groups[0]!)).toBe('Avisos · 2 grupos · 18 miembros');
    expect(communityListSummary(groups[1]!)).toBe('1 grupo · 12 miembros');
    const unknown = community('c4', 'Sin datos', [
      { jid: 'g5', name: 'General', last: null, is_announcement: false },
    ], 0);
    expect(communityMeta(unknown)).toBe('Comunidad · 1 grupo');
    expect(communityListSummary(unknown)).toBe('1 grupo');
    expect(announcementPreview(groups[0]!)).toBe('Sofía: Confirmado el barco');
    expect(announcementPreview(groups[1]!)).toBe('Sin avisos recientes');
    expect(groupPreview(groups[0]!.groups[1]!)).toBe('Sofía: Subí las fotos');
    expect(communityActivityTime(groups[1]!, NOW)).toBe('18 dic');
    expect(announcementTime(groups[0]!, NOW)).toBe('14:10');
    expect(groupTime(groups[0]!.groups[1]!, NOW)).toBe('13:52');
  });
});
