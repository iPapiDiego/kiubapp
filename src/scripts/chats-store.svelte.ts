import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Chat, ChatPresenceState, ChatsListResult, PresenceEvent, SyncProgressEvent } from '../types/wa';
import { isTauriRuntime } from '../lib/platform';
import {
  appendChatPage,
  answeredTyping,
  emptyChatBuckets,
  isDirectPresenceJid,
  placeChatInBuckets,
  removeChatFromBuckets,
  setInboxIncomplete,
  unarchiveInBuckets,
  unreadTotalFor,
  unreadTotalOfSection,
  type ChatBuckets,
} from './chats-logic';
import {
  fetchChannelsPage,
  fetchChatsPage,
  fetchCommunityChatsPage,
} from './chats-data';
import { waChatsList, waLogout, waStatus } from '../lib/tauri/wa';
import { findContacts } from './contact-search';
import {
  applySyncProgressEvent, historyProgressFromStatus, normalizeHistoryStatus, readHistoryDismissed,
  shouldResetDismissalOnState, shouldShowHistoryNotice, writeHistoryDismissed,
  type HistoryStatus,
} from './history-notice';
import { createLiveJournal } from './conversation-logic';
import { recordChatMerge, resetConversationPanels } from './conversation-bus';
import { canShowData, showsConnectingNotice } from './data-state';
import { DEMO_PRESENCE } from './demo-chats';
import { readDemoHistory } from './demo-history';
import { retryUntil } from './retry';

type PresenceMap = Record<string, ChatPresenceState>;
type BucketKind = keyof ChatBuckets;
const MAX_CHAT_PAGES = 50;

/** Estado reactivo y eventos de la lista; separado de la vista para mantenerla corta. */
export function createChatsStore(native: boolean) {
  let buckets = $state<ChatBuckets>(emptyChatBuckets());
  let contactResults = $state<Chat[]>([]);
  let presence = $state<PresenceMap>({});
  let syncPercent = $state<number | null>(null);
  let syncPhase = $state<'syncing' | 'stalled' | 'complete' | null>(null);
  let syncChats = $state(0);
  let syncStallDismissed = $state(false);
  let waState = $state<string | null>(native ? null : 'connected');
  let locked = $state(native);
  let loaded = $state(false);
  let channelsLoaded = $state(false);
  let communitiesLoaded = $state(false);
  let archivedLoaded = $state(false);
  let history = $state<HistoryStatus | null>(null);
  let historyDismissed = $state(readHistoryDismissed());
  let historyOffer = $state(false);
  let revision = 0;
  // Cambios de filas llegados mientras se descarga la lista: la respuesta puede ser anterior.
  const journal = createLiveJournal<ChatBuckets>();
  let contactRevision = 0;
  let refs = 0;
  let dispose: (() => void) | null = null;
  let resolveReady: (() => void) | null = null;
  const readyPromise = new Promise<void>((resolve) => { resolveReady = resolve; });

  const activeChats = $derived(buckets.chats);
  const channelChats = $derived(buckets.channels);
  const communityChats = $derived(buckets.communities);
  const archivedChats = $derived(buckets.archived);
  const connected = $derived(waState === 'connected');
  const connecting = $derived(showsConnectingNotice(waState));
  const unreadTotal = $derived(unreadTotalFor(buckets.chats));
  const channelsUnreadTotal = $derived(unreadTotalOfSection(buckets.channels));
  const communitiesUnreadTotal = $derived(unreadTotalOfSection(buckets.communities));
  const effectiveSyncPercent = $derived(
    syncPhase === 'stalled' && syncStallDismissed ? null : syncPercent,
  );
  const historyNoticeVisible = $derived(
    shouldShowHistoryNotice({
      history, connected, loaded, syncPercent: effectiveSyncPercent, dismissed: historyDismissed,
      offer: historyOffer,
    }),
  );
  const syncStalled = $derived(syncPhase === 'stalled' && !syncStallDismissed && syncPercent !== null && syncPercent < 100);

  function markReady(): void {
    const resolve = resolveReady;
    resolveReady = null;
    resolve?.();
  }

  function loadHistoryStatus(): void {
    if (!native) return;
    void waStatus()
      .then((status) => {
        const value = normalizeHistoryStatus(status?.history);
        if (value) history = value;
        historyOffer = status?.history_offer === true;
        const progress = historyProgressFromStatus(status ?? {});
        if (progress && canShowData(waState)) updateSync(progress);
        else if (historyOffer || value === 'complete') {
          syncPercent = null;
          syncPhase = null;
        }
      })
      .catch(() => {});
  }

  function dismissHistory(): void {
    historyDismissed = true;
    writeHistoryDismissed(true);
  }

  async function relink(): Promise<boolean> {
    if (!native) return false;
    try {
      const confirmed = await waLogout();
      if (!confirmed) return false;
      historyDismissed = false;
      writeHistoryDismissed(false);
      history = null;
      historyOffer = false;
      return true;
    } catch {
      return false;
    }
  }

  async function searchContacts(text: string): Promise<void> {
    const needle = text.trim();
    const current = ++contactRevision;
    if (!native || !needle) {
      contactResults = [];
      return;
    }
    const found = await findContacts(
      needle,
      native,
      (params) => waChatsList({ ...params }),
      (chat) => chat.contact_only === true,
    );
    if (current === contactRevision) contactResults = found;
  }

  function clearData(): void {
    revision += 1;
    contactRevision += 1;
    buckets = emptyChatBuckets();
    journal.clear();
    setInboxIncomplete(false);
    // Al soltar los datos también se olvida la lista conocida por los paneles:
    // una primera carga por páginas no debe parecer que sus chats desaparecieron.
    resetConversationPanels(false);
    contactResults = [];
    presence = {};
    syncPercent = null;
    syncPhase = null;
    syncChats = 0;
    syncStallDismissed = false;
    loaded = false;
    channelsLoaded = false;
    communitiesLoaded = false;
    archivedLoaded = false;
    markReady();
  }

  function canLoad(current: number): boolean {
    return current === revision && !locked && (!native || canShowData(waState));
  }

  function fetcher(kind: BucketKind) {
    if (kind === 'chats') return (cursor: string | null) => fetchChatsPage(false, cursor);
    if (kind === 'archived') return (cursor: string | null) => fetchChatsPage(true, cursor);
    if (kind === 'channels') return (cursor: string | null) => fetchChannelsPage(cursor);
    return (cursor: string | null) => fetchCommunityChatsPage(cursor);
  }

  function applyLoaded(kind: BucketKind, list: Chat[]): void {
    buckets = journal.replay({ ...buckets, [kind]: list });
    if (kind === 'chats') {
      if (!loaded) {
        setInboxIncomplete(false);
        loaded = true;
        if (native && waState === 'connected') loadHistoryStatus();
      }
    } else if (kind === 'archived') {
      archivedLoaded = true;
    } else if (kind === 'channels') {
      channelsLoaded = true;
    } else {
      communitiesLoaded = true;
    }
  }

  /** Primera carga: pinta cada página al llegar sin reordenar lo ya visible. */
  function applyPartialPage(kind: BucketKind, page: Chat[]): void {
    const list = kind === 'chats' ? appendChatPage(buckets.chats, page) : buckets[kind];
    buckets = journal.replay({ ...buckets, [kind]: list });
  }

  async function loadBucket(kind: BucketKind, current: number): Promise<void> {
    // Si la primera carga se reinicia con una página ya pintada, se conserva tal cual
    // hasta que la lista completa la sustituya (no se mezclan páginas nuevas).
    const incremental = kind === 'chats' && !loaded && buckets.chats.length === 0;
    const collected: Chat[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    const fetchPage = fetcher(kind);
    for (let page = 0; page < MAX_CHAT_PAGES; page += 1) {
      let result: ChatsListResult;
      try {
        result = await retryUntil(() => fetchPage(cursor), {
          isCancelled: () => !canLoad(current),
        });
      } catch {
        return;
      }
      if (!canLoad(current)) return;
      const fresh: Chat[] = [];
      for (const chat of result.chats) {
        if (!chat || typeof chat.jid !== 'string' || seen.has(chat.jid)) continue;
        seen.add(chat.jid);
        collected.push(chat);
        fresh.push(chat);
      }
      if (incremental && fresh.length > 0) applyPartialPage(kind, fresh);
      const hasNext = Boolean(result.next_cursor && result.next_cursor !== cursor);
      if (!hasNext) break;
      cursor = result.next_cursor;
    }
    if (!canLoad(current)) return;
    applyLoaded(kind, collected);
  }

  async function refresh(): Promise<void> {
    if (locked || (native && !canShowData(waState))) {
      markReady();
      return;
    }
    const current = ++revision;
    const end = journal.begin();
    if (!loaded) {
      // Una primera carga que se reinicia mantiene lo ya pintado y oculta los
      // contadores parciales hasta que llegue la lista completa.
      setInboxIncomplete(true);
    }
    try {
      await Promise.allSettled([
        loadBucket('chats', current),
        loadBucket('channels', current),
        loadBucket('communities', current),
        loadBucket('archived', current),
      ]);
    } finally {
      end();
      if (current === revision) markReady();
    }
  }

  function applyUpsert(chat: Chat): void {
    const typing = presence[chat.jid];
    // En grupos el sidecar quita solo a quien escribió.
    if (typing?.typing && !typing.typing_by && answeredTyping(findChat(chat.jid), chat)) {
      presence = { ...presence, [chat.jid]: { ...typing, typing: false } };
    }
    journal.record((value) => placeChatInBuckets(value, chat), chat.jid);
    buckets = placeChatInBuckets(buckets, chat);
  }

  /** Solo `merged_into` (aviso del sidecar) relaciona un LID con su número. */
  function removeJid(jid: string, mergedInto?: string): void {
    if (typeof mergedInto === 'string' && mergedInto && mergedInto !== jid && jid.endsWith('@lid')) {
      recordChatMerge(jid, mergedInto);
    }
    journal.record((value) => removeChatFromBuckets(value, jid), jid);
    buckets = removeChatFromBuckets(buckets, jid);
  }

  /** Saca el chat de archivados y lo coloca en su sección correspondiente. */
  function unarchive(jid: string): boolean {
    const next = unarchiveInBuckets(buckets, jid);
    if (!next) return false;
    buckets = next;
    return true;
  }

  function findChat(jid: string): Chat | null {
    for (const list of [buckets.chats, buckets.channels, buckets.communities, buckets.archived]) {
      const found = list.find((chat) => chat.jid === jid);
      if (found) return found;
    }
    return null;
  }

  function updatePresence(event: PresenceEvent): void {
    const online = isDirectPresenceJid(event.jid) ? (event.online ?? null) : null;
    presence = {
      ...presence,
      [event.jid]: { typing: event.typing === true, typing_by: event.typing_by, online },
    };
  }

  function updateSync(payload: SyncProgressEvent): void {
    if (historyOffer && payload.phase === 'stalled') return;
    const next = applySyncProgressEvent({
      percent: syncPercent, phase: syncPhase, chats: syncChats,
      stalledDismissed: syncStallDismissed,
    }, payload);
    syncPercent = next.percent;
    syncPhase = next.phase;
    syncChats = next.chats;
    syncStallDismissed = next.stalledDismissed;
  }

  function dismissSyncStall(): void {
    if (syncPhase === 'stalled') syncStallDismissed = true;
  }

  function setup(): () => void {
    if (native) {
      waState = document.documentElement.dataset.waState ?? null;
      locked = document.documentElement.dataset.locked !== 'false';
    } else {
      waState = 'connected';
      locked = false;
      presence = { ...DEMO_PRESENCE };
      const demo = readDemoHistory();
      history = demo.notice ? 'partial' : null;
      historyOffer = demo.notice;
      if (demo.sync === 'syncing' || demo.sync === 'stalled') {
        syncPercent = 45;
        syncPhase = demo.sync;
        syncChats = 320;
        syncStallDismissed = false;
      } else {
        syncPercent = null;
        syncPhase = null;
        syncChats = 0;
        syncStallDismissed = false;
      }
    }
    const onState = (event: Event): void => {
      const detail = (event as CustomEvent<{ state?: string; history?: unknown }>).detail;
      const state = detail?.state;
      const reported = normalizeHistoryStatus(detail?.history);
      if (reported) {
        history = reported;
        loadHistoryStatus();
      }
      if (shouldResetDismissalOnState(state)) {
        historyDismissed = false;
        writeHistoryDismissed(false);
        if (state !== 'connected') history = null;
      }
      if (!native || typeof state !== 'string' || state === waState) return;
      const previous = waState;
      waState = state;
      // Sin conexión ya no se sabe quién está en línea o escribiendo.
      if (state !== 'connected') presence = {};
      if (!canShowData(state)) {
        clearData();
        return;
      }
      if (!canShowData(previous)) {
        void refresh();
        return;
      }
      if (state === 'connected' && previous !== 'connected') {
        if (!locked) {
          void refresh();
          loadHistoryStatus();
        }
      }
    };
    const onLock = (event: Event): void => {
      const detail = (event as CustomEvent<{ locked?: boolean }>).detail;
      const nextLocked = detail?.locked !== false;
      if (nextLocked === locked) return;
      locked = nextLocked;
      if (locked) {
        clearData();
        return;
      }
      if (native && !canShowData(waState)) return;
      void refresh();
      loadHistoryStatus();
    };
    window.addEventListener('wa-state-change', onState);
    window.addEventListener('shell-lock-changed', onLock);
    let disposed = false;
    const listeners: UnlistenFn[] = [];
    const addListener = (fn: UnlistenFn): void => {
      if (disposed) fn();
      else listeners.push(fn);
    };
    if (native) {
      const blocked = (): boolean => locked || !canShowData(waState);
      void Promise.all([
        listen<{ chat?: Chat }>('wa://chat-upsert', ({ payload }) => {
          if (blocked() || !payload?.chat || typeof payload.chat.jid !== 'string') return;
          applyUpsert(payload.chat);
        }),
        listen<{ jid?: string; merged_into?: string }>('wa://chat-remove', ({ payload }) => {
          if (blocked() || typeof payload?.jid !== 'string') return;
          removeJid(payload.jid, typeof payload.merged_into === 'string' ? payload.merged_into : undefined);
        }),
        listen<PresenceEvent>('wa://presence', ({ payload }) => {
          if (blocked() || !payload || typeof payload.jid !== 'string') return;
          updatePresence(payload);
        }),
        listen<SyncProgressEvent>('wa://sync-progress', ({ payload }) => {
          if (blocked() || !payload) return;
          updateSync(payload);
        }),
      ])
        .then((fns) => fns.forEach(addListener))
        .catch(() => {});
    }
    if (native) {
      if (!locked && canShowData(waState)) {
        loadHistoryStatus();
        void refresh();
      } else {
        markReady();
      }
    } else {
      void refresh();
    }
    return () => {
      disposed = true;
      revision += 1;
      setInboxIncomplete(false);
      window.removeEventListener('wa-state-change', onState);
      window.removeEventListener('shell-lock-changed', onLock);
      listeners.forEach((unlisten) => unlisten());
    };
  }

  function start(): () => void {
    refs += 1;
    if (refs === 1) dispose = setup();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      refs = Math.max(0, refs - 1);
      if (refs === 0) {
        dispose?.();
        dispose = null;
      }
    };
  }

  async function whenReady(): Promise<void> {
    if (loaded && channelsLoaded && communitiesLoaded && archivedLoaded) return;
    if (refs === 0) start();
    await readyPromise;
  }

  return {
    get activeChats() { return activeChats; },
    get channelChats() { return channelChats; },
    get communityChats() { return communityChats; },
    get archivedChats() { return archivedChats; },
    get archivedLoaded() { return archivedLoaded; },
    get channelsLoaded() { return channelsLoaded; },
    get communitiesLoaded() { return communitiesLoaded; },
    get contactResults() { return contactResults; },
    get presence() { return presence; },
    get syncPercent() { return syncPercent; },
    get syncPhase() { return syncPhase; },
    get syncChats() { return syncChats; },
    get syncStalled() { return syncStalled; },
    get unreadTotal() { return unreadTotal; },
    get channelsUnreadTotal() { return channelsUnreadTotal; },
    get communitiesUnreadTotal() { return communitiesUnreadTotal; },
    get loaded() { return loaded; },
    get connecting() { return connecting; },
    get historyNoticeVisible() { return historyNoticeVisible; },
    findChat,
    dismissHistory,
    dismissSyncStall,
    relink,
    searchContacts,
    unarchive,
    refresh,
    whenReady,
    start,
  };
}

let shared: ReturnType<typeof createChatsStore> | null = null;

/** Instancia única compartida por Chats, Canales y Comunidades. */
export function getChatsStore(native: boolean = isTauriRuntime()) {
  if (!shared) shared = createChatsStore(native);
  return shared;
}
