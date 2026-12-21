import type { WaCommunity, WaCommunityGroup } from '../types/wa';
import { formatCallListTime } from './calls-logic';

export function latestGroupActivity(community: WaCommunity): number {
  return community.groups.reduce(
    (max, group) => Math.max(max, group.last?.timestamp ?? 0),
    0,
  );
}

export function sortCommunities(communities: readonly WaCommunity[]): WaCommunity[] {
  return [...communities].sort(
    (a, b) => latestGroupActivity(b) - latestGroupActivity(a) || a.name.localeCompare(b.name, 'es'),
  );
}

export function findAnnouncement(community: WaCommunity): WaCommunityGroup | null {
  return community.groups.find((group) => group.is_announcement) ?? null;
}

export function regularGroups(community: WaCommunity): WaCommunityGroup[] {
  return community.groups.filter((group) => !group.is_announcement);
}

/** Línea de cabecera del detalle: «Comunidad · 18 participantes · 4 grupos». */
export function communityMeta(community: WaCommunity): string {
  const groups = community.groups.length;
  const members = community.member_count;
  const parts = ['Comunidad'];
  if (members > 0) parts.push(`${members} ${members === 1 ? 'participante' : 'participantes'}`);
  parts.push(`${groups} ${groups === 1 ? 'grupo' : 'grupos'}`);
  return parts.join(' · ');
}

/** Subtítulo de la lista: «Avisos · 4 grupos · 18 miembros». */
export function communityListSummary(community: WaCommunity): string {
  const groups = community.groups.length;
  const members = community.member_count;
  const prefix = findAnnouncement(community) ? 'Avisos · ' : '';
  const base = `${prefix}${groups} ${groups === 1 ? 'grupo' : 'grupos'}`;
  if (members <= 0) return base;
  return `${base} · ${members} ${members === 1 ? 'miembro' : 'miembros'}`;
}

export function communityActivityTime(community: WaCommunity, nowSeconds: number): string {
  const active = community.groups
    .map((group) => group.last?.timestamp ?? 0)
    .reduce((max, timestamp) => Math.max(max, timestamp), 0);
  return formatCallListTime(active, nowSeconds);
}

export function groupPreview(group: WaCommunityGroup): string {
  return group.last?.preview ?? 'Sin mensajes recientes';
}

export function groupTime(group: WaCommunityGroup, nowSeconds: number): string {
  return formatCallListTime(group.last?.timestamp ?? 0, nowSeconds);
}

export function announcementPreview(community: WaCommunity): string {
  const announcement = findAnnouncement(community);
  if (!announcement) return 'Sin avisos recientes';
  return announcement.last?.preview ?? 'Sin avisos recientes';
}

export function announcementTime(community: WaCommunity, nowSeconds: number): string {
  const announcement = findAnnouncement(community);
  return formatCallListTime(announcement?.last?.timestamp ?? 0, nowSeconds);
}
