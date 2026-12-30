<script lang="ts">
  import { publishRailTotal } from '../../../scripts/rail-totals';
  import { onMount } from 'svelte';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import { isTauriRuntime } from '../../../lib/platform';
  import type { Chat } from '../../../types/wa';
  import {
    communityGroupChat, mergeCommunityTree, orderedGroups, sortCommunities, type CommunityView,
  } from '../../../scripts/communities-logic';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import {
    currentConversation, onConversationChange, refreshOpenConversations, selectConversation,
    singlePanelOpen,
  } from '../../../scripts/conversation-bus';
  import * as f5data from '../../../scripts/f5-data';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import { clearMediaCaches, isShellReady } from '../../../scripts/media-data';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import CommunitiesList from './CommunitiesList.svelte';

  const native = isTauriRuntime();
  const store = getChatsStore(native);
  let communities = $state<CommunityView[]>([]);
  let loading = $state(true);
  let error = $state('');
  let selectedGroupJid = $state<string | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));
  let sectionActive = $state(false);
  let pendingDemoOpen = $state(false);
  /** Reintento manual (botón): una sola petición de red, sin bucle. */
  let refreshRemote: () => Promise<void> = () => Promise.resolve();
  /** Estilo del aviso de error; CommunitiesList lo coloca debajo del título. */
  const errorNoticeClass = 'glass-bar mx-gutter-xs flex items-center justify-between gap-gutter-sm rounded-xl px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface-variant';

  const knownChats = $derived<Chat[]>([
    ...store.activeChats,
    ...store.channelChats,
    ...store.communityChats,
    ...store.archivedChats,
  ]);
  const merged = $derived(
    sortCommunities(mergeCommunityTree(communities, store.communityChats, knownChats)),
  );

  function findGroup(jid: string): Chat | null {
    for (const community of merged) {
      const group = orderedGroups(community).find((item) => item.jid === jid);
      if (!group) continue;
      const live = knownChats.find((chat) => chat.jid === jid);
      return communityGroupChat(community.jid, group, live);
    }
    return null;
  }

  function selectGroup(chat: Chat): void {
    selectedGroupJid = chat.jid;
    pendingDemoOpen = false;
    selectConversation({ jid: chat.jid, name: chat.name, kind: 'group' }, { origin: 'communities' });
  }

  function firstGroupChat(): Chat | null {
    const community = merged[0];
    const group = community ? orderedGroups(community)[0] : null;
    if (!community || !group) return null;
    const live = knownChats.find((chat) => chat.jid === group.jid);
    return communityGroupChat(community.jid, group, live);
  }

  function syncSectionConversation(): void {
    if (!sectionActive) return;
    const current = selectedGroupJid ? findGroup(selectedGroupJid) : null;
    if (current) {
      pendingDemoOpen = false;
      selectConversation({ jid: current.jid, name: current.name, kind: 'group' }, { origin: 'communities' });
      return;
    }
    // Mientras se relee, el grupo elegido se conserva.
    if (selectedGroupJid && loading) return;
    if (selectedGroupJid) selectedGroupJid = null;
    const first = !native ? firstGroupChat() : null;
    if (first) {
      selectGroup(first);
      return;
    }
    if (!native) {
      if (!singlePanelOpen()) return;
      pendingDemoOpen = true;
      return;
    }
    selectConversation(null, { origin: 'communities' });
  }

  $effect(() => {
    if (!loading && selectedGroupJid && !findGroup(selectedGroupJid)) selectedGroupJid = null;
  });

  let knownGroupJids: Set<string> | null = null;
  $effect(() => {
    const chats = merged.flatMap((community) => orderedGroups(community).map((group) => {
      const live = knownChats.find((chat) => chat.jid === group.jid);
      const chat = communityGroupChat(community.jid, group, live);
      return { jid: chat.jid, name: chat.name, kind: 'group' as const };
    }));
    const jids = new Set(chats.map((chat) => chat.jid));
    const current = currentConversation()?.jid ?? null;
    const disappeared = knownGroupJids !== null && current !== null
      && knownGroupJids.has(current) && !jids.has(current);
    knownGroupJids = jids;
    refreshOpenConversations(chats);
    if (disappeared && !native && sectionActive && singlePanelOpen()) {
      const first = firstGroupChat();
      if (first) selectGroup(first);
    }
  });

  $effect(() => {
    sectionActive;
    merged;
    knownChats;
    loading;
    if (!sectionActive || !pendingDemoOpen || native || selectedGroupJid) return;
    const first = firstGroupChat();
    if (first) selectGroup(first);
  });

  $effect(() => {
    publishRailTotal('communities-unread-total', store.communitiesUnreadTotal);
  });

  onMount(() => {
    const stopStore = store.start();
    let active = true;
    let localSeq = 0;
    let remoteSeq = 0;
    let remoteInFlight: Promise<void> | null = null;
    let localInFlight: Promise<void> | null = null;
    let localLoaded = false;

    function clearView(): void {
      localSeq += 1;
      remoteSeq += 1;
      remoteInFlight = null;
      localInFlight = null;
      localLoaded = false;
      communities = [];
      loading = true;
      error = '';
      selectedGroupJid = null;
    }

    function loadLocal(force = false): Promise<void> {
      if (!active || (localLoaded && !force)) return Promise.resolve();
      if (localInFlight && !force) return localInFlight;
      const generation = accountGeneration();
      const seq = ++localSeq;
      let request: Promise<void>;
      request = (async () => {
        try {
          const local = await f5data.loadCommunitiesLocal();
          if (!active || seq !== localSeq || generation !== accountGeneration()) return;
          if (local && Array.isArray(local.communities)) {
            communities = local.communities as CommunityView[];
            localLoaded = true;
            error = '';
            loading = false;
          }
        } catch {
          // Sin árbol local se intenta la red; si también falla se muestra el aviso.
        }
      })().finally(() => {
        if (localInFlight === request) localInFlight = null;
      });
      localInFlight = request;
      return request;
    }

    // Una sola petición de red por intento, sin bucle: se repite al conectar o con Reintentar.
    function refreshRemoteNative(): Promise<void> {
      if (!active) return Promise.resolve();
      if (remoteInFlight) return remoteInFlight;
      const generation = accountGeneration();
      const seq = ++remoteSeq;
      let request: Promise<void>;
      request = (async () => {
        try {
          const list = await f5data.loadCommunities(false);
          if (!active || seq !== remoteSeq || generation !== accountGeneration()) return;
          communities = list as CommunityView[];
          localLoaded = true;
          error = '';
          loading = false;
        } catch {
          if (!active || seq !== remoteSeq || generation !== accountGeneration()) return;
          loading = false;
          error = communities.length > 0
            ? 'No se pudieron actualizar las comunidades.'
            : 'No se pudieron cargar las comunidades.';
        }
      })().finally(() => {
        if (remoteInFlight === request) remoteInFlight = null;
      });
      remoteInFlight = request;
      return request;
    }

    async function loadDemo(force: boolean): Promise<void> {
      if (!active) return;
      const generation = accountGeneration();
      const seq = ++remoteSeq;
      try {
        const list = await f5data.loadCommunities(force);
        if (!active || seq !== remoteSeq || generation !== accountGeneration()) return;
        communities = list as CommunityView[];
        error = '';
        loading = false;
      } catch {
        if (!active || seq !== remoteSeq || generation !== accountGeneration()) return;
        loading = false;
        error = communities.length > 0
          ? 'No se pudieron actualizar las comunidades.'
          : 'No se pudieron cargar las comunidades.';
      }
    }

    async function loadSnapshot(): Promise<void> {
      if (native) {
        await loadLocal();
        if (active) await refreshRemoteNative();
      } else {
        await loadDemo(false);
      }
    }
    refreshRemote = () => (native ? refreshRemoteNative() : loadDemo(true));

    const life = watchSectionData({
      section: 'communities',
      release: clearView,
      unload: () => {
        localSeq += 1;
        remoteSeq += 1;
        remoteInFlight = null;
        localInFlight = null;
        localLoaded = false;
        communities = [];
        loading = true;
        error = '';
      },
      restore: () => loadSnapshot(),
      revalidate: () => {
        if (loading) return undefined;
        return native ? loadSnapshot() : loadDemo(false);
      },
    });
    const stopAccount = onAccountChange((change) => {
      if (!active) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        clearView();
        return;
      }
      if (isShellReady() && !life.isReleased()) {
        if (native) void loadSnapshot();
        else void loadDemo(true);
      }
    });
    if (isShellReady()) void loadSnapshot();
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    const stopConversation = onConversationChange(() => {
      if (!sectionActive) return;
      const selection = currentConversation();
      const group = selection ? findGroup(selection.jid) : null;
      if (group) pendingDemoOpen = false;
      selectedGroupJid = group ? group.jid : null;
    });
    const onView = (event: Event): void => {
      const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
      sectionActive = detail?.section === 'communities' && detail?.panel === 'whatsapp';
      pendingDemoOpen = sectionActive && !native && singlePanelOpen();
      syncSectionConversation();
    };
    const onOpen = (event: Event): void => {
      const jid = (event as CustomEvent<{ chatJid?: string }>).detail?.chatJid;
      if (!jid) return;
      const chat = findGroup(jid) ?? store.communityChats.find((item) => item.jid === jid) ?? null;
      if (chat) selectGroup(chat);
    };
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (!nextLocked) return;
      selectedGroupJid = null;
    };
    const pane = document.querySelector<HTMLElement>('#communities-pane');
    sectionActive = Boolean(pane && !pane.hidden);
    if (sectionActive && !native && singlePanelOpen()) pendingDemoOpen = true;
    window.addEventListener('shell-view-changed', onView);
    window.addEventListener('shell-open-chat', onOpen);
    window.addEventListener('shell-lock-changed', onLock);
    return () => {
      active = false;
      refreshRemote = () => Promise.resolve();
      stopStore();
      life.stop();
      stopAccount();
      stopClock();
      stopConversation();
      window.removeEventListener('shell-view-changed', onView);
      window.removeEventListener('shell-open-chat', onOpen);
      window.removeEventListener('shell-lock-changed', onLock);
    };
  });

</script>

<div class="flex h-full min-h-0 flex-col">
  <div class="min-h-0 flex-1">
    <CommunitiesList
      communities={merged}
      {knownChats}
      activeGroupJid={selectedGroupJid}
      {loading}
      {error}
      noticeClass={errorNoticeClass}
      onretry={() => void refreshRemote()}
      {now}
      onselectgroup={(_community, _group, chat) => selectGroup(chat)}
    />
  </div>
</div>
