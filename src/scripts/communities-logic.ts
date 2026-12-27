import type { Chat, WaCommunity, WaCommunityGroup } from '../types/wa';
import { formatCallListTime } from './calls-logic';

/** Comunidad visible: los recuentos/foto pueden ser desconocidos (null) mientras es local. */
export type CommunityView = Omit<WaCommunity, 'member_count' | 'avatar_available'> & {
  member_count: number | null;
  avatar_available: boolean | null;
};

export function latestGroupActivity(community: Pick<CommunityView, 'groups'>): number {
  return community.groups.reduce(
    (max, group) => Math.max(max, group.last?.timestamp ?? 0),
    0,
  );
}

export function sortCommunities(communities: readonly CommunityView[]): CommunityView[] {
  return [...communities].sort(
    (a, b) => latestGroupActivity(b) - latestGroupActivity(a) || a.name.localeCompare(b.name, 'es'),
  );
}

export function findAnnouncement(community: Pick<WaCommunity, 'groups'>): WaCommunityGroup | null {
  return community.groups.find((group) => group.is_announcement) ?? null;
}

export function regularGroups(community: Pick<WaCommunity, 'groups'>): WaCommunityGroup[] {
  return community.groups.filter((group) => !group.is_announcement);
}

/** Grupos con los avisos (is_announcement) siempre primero. */
export function orderedGroups(community: Pick<WaCommunity, 'groups'>): WaCommunityGroup[] {
  return [...community.groups].sort(
    (a, b) => Number(b.is_announcement) - Number(a.is_announcement),
  );
}

/** Aplica los chats en vivo (altas, bajas, cambios de comunidad) al árbol de comunidades. */
export function mergeCommunityTree(
  communities: readonly CommunityView[],
  communityChats: readonly Chat[],
  knownChats: readonly Chat[] = [],
): CommunityView[] {
  const all = new Map<string, Chat>();
  for (const chat of knownChats) all.set(chat.jid, chat);
  for (const chat of communityChats) all.set(chat.jid, chat);
  const live = new Map(communityChats.map((chat) => [chat.jid, chat]));
  const merged: CommunityView[] = [];
  for (const community of communities) {
    const parent = all.get(community.jid);
    if (parent?.archived) continue;
    if (parent && !parent.is_community) continue;
    const seen = new Set<string>();
    const groups: WaCommunityGroup[] = [];
    for (const group of community.groups) {
      const chat = all.get(group.jid);
      if (chat?.archived) continue;
      if (chat && chat.community_jid !== community.jid) continue;
      seen.add(group.jid);
      groups.push({
        jid: group.jid,
        name: chat?.name || group.name,
        last: live.get(group.jid)?.last ?? chat?.last ?? group.last,
        is_announcement: chat?.is_announcement ?? group.is_announcement,
      });
    }
    for (const chat of communityChats) {
      if (chat.community_jid !== community.jid || seen.has(chat.jid)) continue;
      groups.push({
        jid: chat.jid,
        name: chat.name,
        last: chat.last,
        is_announcement: Boolean(chat.is_announcement),
      });
    }
    merged.push({
      ...community,
      name: parent?.name || community.name,
      groups: groups.sort((a, b) => Number(b.is_announcement) - Number(a.is_announcement)),
    });
  }
  return merged;
}

/** Convierte un grupo de comunidad en Chat para reutilizar ChatRow. */
export function communityGroupChat(
  communityJid: string,
  group: WaCommunityGroup,
  live?: Chat,
): Chat {
  return live ?? {
    jid: group.jid,
    name: group.name,
    kind: 'group',
    last: group.last,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: communityJid,
    is_announcement: group.is_announcement,
  };
}

/** Línea de cabecera del detalle: «Comunidad · 18 participantes · 4 grupos». */
export function communityMeta(community: Pick<CommunityView, 'groups' | 'member_count'>): string {
  const groups = community.groups.length;
  const members = community.member_count;
  const parts = ['Comunidad'];
  if (typeof members === 'number' && members > 0) {
    parts.push(`${members} ${members === 1 ? 'participante' : 'participantes'}`);
  }
  parts.push(`${groups} ${groups === 1 ? 'grupo' : 'grupos'}`);
  return parts.join(' · ');
}

/** Subtítulo de la lista: «Avisos · 4 grupos · 18 miembros». Desconocido no se pinta. */
export function communityListSummary(community: Pick<CommunityView, 'groups' | 'member_count' | 'jid' | 'name' | 'avatar_available'>): string {
  const groups = community.groups.length;
  const members = community.member_count;
  const prefix = findAnnouncement(community) ? 'Avisos · ' : '';
  const base = `${prefix}${groups} ${groups === 1 ? 'grupo' : 'grupos'}`;
  if (typeof members !== 'number' || members <= 0) return base;
  return `${base} · ${members} ${members === 1 ? 'miembro' : 'miembros'}`;
}

export function communityActivityTime(community: Pick<WaCommunity, 'groups'>, nowSeconds: number): string {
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
