<script lang="ts">
  import { publishRailTotal } from '../../../scripts/rail-totals';
  import { onMount } from 'svelte';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import { isTauriRuntime } from '../../../lib/platform';
  import type { Chat, WaCommunity } from '../../../types/wa';
  import {
    communityGroupChat, mergeCommunityTree, orderedGroups, sortCommunities,
  } from '../../../scripts/communities-logic';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import {
    currentConversation, onConversationChange, refreshOpenConversations, selectConversation,
    singlePanelOpen,
  } from '../../../scripts/conversation-bus';
  import { loadCommunities } from '../../../scripts/f5-data';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import { clearMediaCaches, isShellReady } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import CommunitiesList from './CommunitiesList.svelte';

  const native = isTauriRuntime();
  const store = getChatsStore(native);
  let communities = $state<WaCommunity[]>([]);
  let loading = $state(true);
  let error = $state('');
  let selectedGroupJid = $state<string | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));
  let sectionActive = $state(false);
  let pendingDemoOpen = $state(false);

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
    selectConversation({ jid: chat.jid, name: chat.name, kind: 'group' });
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
      selectConversation({ jid: current.jid, name: current.name, kind: 'group' });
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
    selectConversation(null);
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
    let loadSeq = 0;

    function clearView(): void {
      loadSeq += 1;
      communities = [];
      loading = true;
      error = '';
      selectedGroupJid = null;
    }

    function loadData(force: boolean): Promise<void> {
      if (!active) return Promise.resolve();
      const generation = accountGeneration();
      const seq = ++loadSeq;
      return retryUntil(() => loadCommunities(force), {
        isCancelled: () => !active || seq !== loadSeq || generation !== accountGeneration()
          || !isShellReady(),
      })
        .then((list) => {
          if (!active || seq !== loadSeq || generation !== accountGeneration()) return;
          communities = list;
          error = '';
        })
        .catch(() => {
          // Cancelado por bloqueo o cambio de cuenta: se recargará al volver.
        })
        .finally(() => {
          if (active && seq === loadSeq && generation === accountGeneration() && isShellReady()) {
            loading = false;
          }
        });
    }

    const life = watchSectionData({
      section: 'communities',
      release: clearView,
      unload: () => {
        loadSeq += 1;
        communities = [];
        loading = true;
        error = '';
      },
      restore: () => loadData(false),
      revalidate: () => (loading ? undefined : loadData(false)),
    });
    const stopAccount = onAccountChange((change) => {
      if (!active) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        clearView();
        return;
      }
      if (isShellReady() && !life.isReleased()) void loadData(true);
    });
    if (isShellReady()) void loadData(false);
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

<div class="h-full min-h-0">
  {#if error}
    <p role="alert" class="glass-bar mx-gutter-md my-gutter-sm rounded-xl p-gutter-sm text-center text-body-sm text-error">
      {error}
    </p>
  {/if}
  <div class="h-full min-h-0">
    <CommunitiesList
      communities={merged}
      {knownChats}
      activeGroupJid={selectedGroupJid}
      {loading}
      {error}
      {now}
      onselectgroup={(_community, _group, chat) => selectGroup(chat)}
    />
  </div>
</div>
