<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import type { ChatMeta, MediaFilter } from '../../../scripts/media-logic';
  import { buildGalleryFolders, filterGallery } from '../../../scripts/media-logic';
  import { SEARCH_DEBOUNCE_MS } from '../../../scripts/chats-logic';
  import { loadChatMeta, loadGallery, whenShellReady } from '../../../scripts/media-data';
  import GalleryFolders from './GalleryFolders.svelte';
  import GalleryMediaPanel from './GalleryMediaPanel.svelte';
  import GalleryLightbox from './GalleryLightbox.svelte';

  let messages = $state<Message[]>([]);
  let chats = $state<Record<string, ChatMeta>>({});
  let loading = $state(true);
  let filter = $state<MediaFilter>('all');
  let chatJid = $state<string | null>(null);
  let inputQuery = $state('');
  let query = $state('');
  let selectionMode = $state(false);
  let selectedIds = $state<string[]>([]);
  let lightboxIndex = $state<number | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));

  const folders = $derived(buildGalleryFolders(messages, chats));
  const visible = $derived(filterGallery(messages, { filter, chatJid, query }, chats));
  const activeFolder = $derived(folders.find((folder) => folder.chatJid === chatJid) ?? folders[0]);
  const title = $derived(activeFolder?.name ?? 'Todos los chats');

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
    const stop = whenShellReady(() => {
      void loadChatMeta().then((meta) => {
        if (active) chats = meta;
      });
      void loadGallery().then((list) => {
        if (active) {
          messages = list;
          loading = false;
        }
      });
    });
    const clock = setInterval(() => {
      now = Math.floor(Date.now() / 1000);
    }, 60_000);
    return () => {
      active = false;
      stop();
      clearInterval(clock);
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

  function handleKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && selectionMode && lightboxIndex === null) toggleSelectionMode();
  }
</script>

<svelte:window onkeydown={handleKey} />

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <GalleryFolders
    {folders}
    totalCount={folders[0]?.count ?? 0}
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
    {selectionMode}
    {selectedIds}
    {title}
    onactivate={activate}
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
