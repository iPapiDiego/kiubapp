<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import type { ChatMeta, MediaFilter } from '../../../scripts/media-logic';
  import { buildGalleryFolders, filterGallery } from '../../../scripts/media-logic';
  import { SEARCH_DEBOUNCE_MS } from '../../../scripts/chats-logic';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import { onGalleryChatTarget } from '../../../scripts/conversation-media-link';
  import { isTauriRuntime } from '../../../lib/platform';
  import { onChatCleared } from '../../../lib/tauri/wa';
  import { isClearedByChatEvent, subscribeChatCleared } from '../../../scripts/chat-cleared';
  import { clearChatMediaCaches } from '../../../scripts/conversation-media';
  import {
    clearMediaCaches,
    forgetChatMediaCache,
    isShellReady,
    loadChatMeta,
    loadGalleryPage,
  } from '../../../scripts/media-data';
  import {
    EMPTY_MEDIA_PAGE,
    MediaPager,
    type MediaPageSnapshot,
  } from '../../../scripts/media-pagination';
  import GalleryFolders from './GalleryFolders.svelte';
  import GalleryMediaPanel from './GalleryMediaPanel.svelte';
  import GalleryLightbox from './GalleryLightbox.svelte';

  let feed = $state<MediaPageSnapshot>(EMPTY_MEDIA_PAGE);
  const pager = new MediaPager(loadGalleryPage, (next) => {
    feed = next;
  });
  const messages = $derived(feed.messages);
  let chats = $state<Record<string, ChatMeta>>({});
  let filter = $state<MediaFilter>('all');
  let chatJid = $state<string | null>(null);
  let inputQuery = $state('');
  let query = $state('');
  let selectionMode = $state(false);
  let selectedIds = $state<string[]>([]);
  let lightboxIndex = $state<number | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));

  const loading = $derived(feed.loading && messages.length === 0);
  const folders = $derived(
    buildGalleryFolders(messages, chats, { partial: feed.hasMore && messages.length > 0 }),
  );
  const visible = $derived(filterGallery(messages, { filter, chatJid, query }, chats));
  const activeFolder = $derived(folders.find((folder) => folder.chatJid === chatJid) ?? folders[0]);
  const title = $derived(activeFolder?.name ?? 'Todos los chats');

  let lastScope: string | null = null;
  $effect(() => {
    const next = `${filter}|${chatJid ?? ''}|${query}`;
    if (lastScope === null) {
      lastScope = next;
      return;
    }
    if (next === lastScope) return;
    lastScope = next;
    pager.setQuery(next);
    if (isShellReady() && !pager.snapshot.loadedOnce && !pager.snapshot.loading && !pager.snapshot.error) {
      void pager.loadFirst();
    }
  });

  $effect(() => {
    const next = inputQuery.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      query = next;
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (lightboxIndex !== null && lightboxIndex >= visible.length) lightboxIndex = null;
  });

  onMount(() => {
    let active = true;
    let loadSeq = 0;

    function clearView(): void {
      loadSeq += 1;
      pager.reset();
      chats = {};
      filter = 'all';
      chatJid = null;
      inputQuery = '';
      query = '';
      selectionMode = false;
      selectedIds = [];
      lightboxIndex = null;
    }

    function release(): void {
      loadSeq += 1;
      pager.reset();
      chats = {};
      selectionMode = false;
      selectedIds = [];
      lightboxIndex = null;
    }

    function loadData(force: boolean, keep = false): Promise<unknown> | void {
      if (!active) return;
      const generation = accountGeneration();
      const seq = ++loadSeq;
      void loadChatMeta(force).then((meta) => {
        if (!active || seq !== loadSeq || generation !== accountGeneration()) return;
        if (!isShellReady()) return;
        chats = meta;
      });
      return keep ? pager.refresh() : pager.loadFirst();
    }

    const life = watchSectionData({
      section: 'media',
      release,
      unload: () => {
        loadSeq += 1;
        pager.reset();
        chats = {};
      },
      busy: () => lightboxIndex !== null,
      restore: () => loadData(false),
      revalidate: () => loadData(false, true),
    });
    const stopAccount = onAccountChange((change) => {
      if (!active) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        clearView();
        return;
      }
      if (isShellReady() && !life.isReleased()) void loadData(true, true);
    });
    const stopGalleryTarget = onGalleryChatTarget((jid) => {
      chatJid = jid;
      filter = 'all';
      inputQuery = '';
      query = '';
    });
    if (isShellReady()) loadData(false);
    const stopCleared = isTauriRuntime()
      ? subscribeChatCleared(onChatCleared, (event) => {
          if (!active) return;
          pager.removeMatching((message) => isClearedByChatEvent(message, event));
          forgetChatMediaCache(event.chat_jid);
          clearChatMediaCaches(event.chat_jid);
        })
      : () => {};
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    return () => {
      active = false;
      stopCleared();
      stopGalleryTarget();
      life.stop();
      stopAccount();
      stopClock();
      pager.dispose();
    };
  });

  function setFolder(jid: string | null): void {
    chatJid = jid;
  }

  function setFilter(next: MediaFilter): void {
    filter = next;
  }

  function toggleSelectionMode(): void {
    selectionMode = !selectionMode;
    if (!selectionMode) selectedIds = [];
  }

  function activate(message: Message): void {
    if (selectionMode) {
      selectedIds = selectedIds.includes(message.id)
        ? selectedIds.filter((id) => id !== message.id)
        : [...selectedIds, message.id];
      return;
    }
    const index = visible.findIndex((item) => item.id === message.id);
    if (index >= 0) lightboxIndex = index;
  }

  function loadMore(): void {
    void pager.loadMore();
  }

  function retryLoad(): void {
    void pager.retry();
  }

  function handleKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && selectionMode && lightboxIndex === null) toggleSelectionMode();
  }
</script>

<svelte:window onkeydown={handleKey} />

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <GalleryFolders
    {folders}
    totalCount={folders[0]?.count ?? 0}
    partial={feed.hasMore && messages.length > 0}
    {loading}
    activeJid={chatJid}
    {filter}
    {inputQuery}
    {selectionMode}
    selectedCount={selectedIds.length}
    onselectfolder={setFolder}
    onfilter={setFilter}
    onquery={(value) => {
      inputQuery = value;
    }}
    ontoggleselection={toggleSelectionMode}
  />
  <GalleryMediaPanel
    items={visible}
    {chats}
    {now}
    {loading}
    hasMore={feed.hasMore}
    loadingMore={feed.loadingMore}
    loadError={feed.error}
    {selectionMode}
    {selectedIds}
    {title}
    onactivate={activate}
    onloadmore={loadMore}
    onretry={retryLoad}
  />
</div>

<GalleryLightbox
  messages={visible}
  index={lightboxIndex}
  {chats}
  {now}
  onclose={() => {
    lightboxIndex = null;
  }}
  onindex={(next) => {
    lightboxIndex = next;
  }}
/>
