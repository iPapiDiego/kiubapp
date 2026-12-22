import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Chat, WaCommunity } from '../../src/types/wa';
import {
  communityGroupChat,
  mergeCommunityTree,
  orderedGroups,
} from '../../src/scripts/communities-logic';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function chat(overrides: Partial<Chat> & { jid: string }): Chat {
  return {
    name: overrides.jid,
    kind: 'group',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    ...overrides,
  };
}

const community: WaCommunity = {
  jid: '10@g.us',
  name: 'Costa Brava',
  avatar_available: false,
  member_count: 18,
  groups: [
    { jid: '12@g.us', name: 'Calas', last: null, is_announcement: false },
    { jid: '11@g.us', name: 'Avisos', last: null, is_announcement: true },
  ],
};

describe('árbol de comunidades con chats en vivo', () => {
  test('avisos primero', () => {
    expect(orderedGroups(community).map((group) => group.jid)).toEqual(['11@g.us', '12@g.us']);
  });

  test('fusiona nombres y último mensaje en vivo y quita grupos que salieron o se archivaron', () => {
    const chats = [
      chat({ jid: '10@g.us', is_community: true, name: 'Costa Brava 2026' }),
      chat({
        jid: '11@g.us', community_jid: '10@g.us', is_announcement: true,
        name: 'Avisos', last: { preview: 'Barco confirmado', from_me: false, timestamp: 100, status: null },
      }),
      chat({ jid: '13@g.us', community_jid: '10@g.us', name: 'Nuevo grupo' }),
    ];
    const known = [...chats, chat({ jid: '12@g.us', name: 'Calas', community_jid: undefined })];
    const [merged] = mergeCommunityTree([community], chats, known);
    expect(merged!.name).toBe('Costa Brava 2026');
    expect(merged!.groups.map((group) => group.jid)).toEqual(['11@g.us', '13@g.us']);
    expect(merged!.groups[0]!.last?.preview).toBe('Barco confirmado');
  });

  test('oculta comunidad o grupo archivados', () => {
    const parentArchived = [chat({ jid: '10@g.us', is_community: true, archived: true })];
    expect(mergeCommunityTree([community], [], parentArchived)).toEqual([]);
    const active = [chat({ jid: '10@g.us', is_community: true })];
    const archivedGroup = [...active, chat({ jid: '11@g.us', community_jid: '10@g.us', archived: true })];
    const [merged] = mergeCommunityTree([community], active, archivedGroup);
    expect(merged!.groups.map((group) => group.jid)).toEqual(['12@g.us']);
  });

  test('communityGroupChat reutiliza el chat en vivo si existe', () => {
    const live = chat({ jid: '11@g.us', name: 'Avisos en vivo', unread: 2 });
    const group = community.groups[1]!;
    expect(communityGroupChat('10@g.us', group, live)).toBe(live);
    const fallback = communityGroupChat('10@g.us', group);
    expect(fallback.kind).toBe('group');
    expect(fallback.community_jid).toBe('10@g.us');
    expect(fallback.is_announcement).toBe(true);
  });
});

describe('Canales y Comunidades aparte en la interfaz', () => {
  test('la barra lateral pone Canales y Comunidades tras Archivados con contador e iconos', () => {
    const rail = read('src/components/whatsapp/NavRail.astro');
    const archived = rail.indexOf("section: 'archived'");
    const channels = rail.indexOf("section: 'channels'");
    const communities = rail.indexOf("section: 'communities'");
    const calls = rail.indexOf("section: 'calls'");
    expect(channels).toBeGreaterThan(archived);
    expect(communities).toBeGreaterThan(channels);
    expect(calls).toBeGreaterThan(communities);
    expect(rail).toContain("label: 'Canales'");
    expect(rail).toContain('icon: ICONS.campaign');
    expect(rail).toContain("badgeId: 'rail-channels-count'");
    expect(rail).toContain("label: 'Comunidades'");
    expect(rail).toContain('icon: ICONS.groups');
    expect(rail).toContain("badgeId: 'rail-communities-count'");
    expect(read('src/components/whatsapp/NavRailItem.astro')).toContain('aria-label={label}');
  });

  test('el menú «…» de Chats ya no contiene Canales ni Comunidades', () => {
    const pane = read('src/components/whatsapp/ChatListPane.svelte');
    const start = pane.indexOf('aria-label="Más opciones"');
    const end = pane.indexOf('store.archivedChats.length', start);
    const block = pane.slice(start, end);
    expect(block).toContain('openArchived');
    expect(block).not.toContain('campaign');
    expect(block).not.toContain('groups');
  });

  test('index comparte una sola conversación entre Chats, Canales y Comunidades', () => {
    const page = read('src/pages/index.astro');
    expect((page.match(/<ConversationPane/g) ?? []).length).toBe(1);
    expect(page).toContain('id="chats-pane"');
    expect(page).toContain('id="channels-pane"');
    expect(page).toContain('id="communities-pane"');
    expect(page).toContain('id="conversation-slot"');
  });

  test('Canales reutiliza ChatRow, tiene búsqueda, Todos/No leídos y estados vacíos', () => {
    const channels = read('src/components/whatsapp/channels/ChannelsPane.svelte');
    expect(channels).toContain("import ChatRow from '../ChatRow.svelte'");
    expect(channels).toContain('aria-label="Buscar canales"');
    expect(channels).toContain("label: 'Todos'");
    expect(channels).toContain("label: 'No leídos'");
    expect(channels).toContain('No hay canales');
    expect(channels).toContain('Sin resultados en canales');
    expect(channels).toContain('No hay canales sin leer');
    expect(channels).not.toContain('Composer');
  });

  test('Comunidades muestra sus grupos dentro y abre la conversación sin salir', () => {
    const view = read('src/components/whatsapp/communities/CommunitiesView.svelte');
    const list = read('src/components/whatsapp/communities/CommunitiesList.svelte');
    expect(view).toContain('selectConversation');
    expect(view).not.toContain("section: 'chats'");
    expect(list).toContain('orderedGroups(community)');
    expect(list).toContain('ChatRow');
  });

  test('shell enruta wa-chat-open a la sección del chat y actualiza sus contadores', () => {
    const shell = read('src/scripts/shell.ts');
    expect(shell).toContain("window.addEventListener('wa-chat-open'");
    expect(shell).toContain('chatRouteSection(chat, jid)');
    expect(shell).toContain("'shell-open-chat'");
    expect(shell).toContain("'rail-channels-count'");
    expect(shell).toContain("'rail-communities-count'");
    expect(shell).toContain("'channels-unread-total'");
    expect(shell).toContain("'communities-unread-total'");
  });

  test('el store comparte cubetas y emite los contadores de cada sección', () => {
    const store = read('src/scripts/chats-store.svelte.ts');
    expect(store).toContain('export function getChatsStore');
    expect(store).toContain('placeChatInBuckets');
    expect(store).toContain('channelsUnreadTotal');
    expect(store).toContain('communitiesUnreadTotal');
    const chats = read('src/components/whatsapp/ChatListPane.svelte');
    expect(chats).toContain("'chats-unread-total'");
    const channels = read('src/components/whatsapp/channels/ChannelsPane.svelte');
    expect(channels).toContain("'channels-unread-total'");
    const communities = read('src/components/whatsapp/communities/CommunitiesView.svelte');
    expect(communities).toContain("'communities-unread-total'");
  });
});

describe('datos demo de Canales y Comunidades', () => {
  test('incluye canales de ejemplo y comunidades con avisos', async () => {
    const { demoChannelsFor, demoCommunityChatsFor } = await import('../../src/scripts/demo-chats');
    const channels = demoChannelsFor();
    expect(channels.length).toBeGreaterThan(0);
    expect(channels.every((item) => item.kind === 'channel')).toBe(true);
    const communities = demoCommunityChatsFor();
    expect(communities.some((item) => item.is_community)).toBe(true);
    expect(communities.some((item) => item.is_announcement && item.community_jid)).toBe(true);
    expect(communities.some((item) => item.community_jid && !item.is_announcement)).toBe(true);
  });
});
