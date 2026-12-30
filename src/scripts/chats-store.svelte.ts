import type { Chat, ChatPresenceState, PresenceEvent, SyncProgressEvent } from '../types/wa';
import { isTauriRuntime } from '../lib/platform';
import {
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
import { createChatPages, type BucketKind } from './chats-store-pages';
import { attachChatStoreEvents } from './chats-store-events';

type PresenceMap = Record<string, ChatPresenceState>;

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
  const effectiveSyncPercent = $derived(syncPhase === 'stalled' && syncStallDismissed ? null : syncPercent);
  const historyNoticeVisible = $derived(shouldShowHistoryNotice({
    history, connected, loaded, syncPercent: effectiveSyncPercent, dismissed: historyDismissed,
    offer: historyOffer,
  }));
  const syncStalled = $derived(syncPhase === 'stalled' && !syncStallDismissed && syncPercent !== null && syncPercent < 100);

  function markReady(): void {
    const resolve = resolveReady;
    resolveReady = null; resolve?.();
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
    historyDismissed = true; writeHistoryDismissed(true);
  }

  async function relink(): Promise<boolean> {
    if (!native) return false;
    try {
      const confirmed = await waLogout();
      if (!confirmed) return false;
      historyDismissed = false; writeHistoryDismissed(false);
      history = null; historyOffer = false;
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
    syncPercent = null; syncPhase = null; syncChats = 0; syncStallDismissed = false;
    loaded = false; channelsLoaded = false; communitiesLoaded = false; archivedLoaded = false;
    markReady();
  }

  function onBucketLoaded(kind: BucketKind): void {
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

  const pages = createChatPages({
    native, getWaState: () => waState, isLocked: () => locked,
    getRevision: () => revision, nextRevision: () => ++revision,
    isLoaded: () => loaded, getBuckets: () => buckets, setBuckets: (value) => { buckets = value; },
    replay: (value) => journal.replay(value), beginJournal: () => journal.begin(),
    onLoaded: onBucketLoaded, markReady,
  });

  async function refresh(): Promise<void> {
    return pages.refresh();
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
    const stopNative = attachChatStoreEvents(native, {
      blocked: () => locked || !canShowData(waState),
      applyUpsert, removeJid, updatePresence, updateSync,
    });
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
      revision += 1;
      setInboxIncomplete(false);
      window.removeEventListener('wa-state-change', onState);
      window.removeEventListener('shell-lock-changed', onLock);
      stopNative();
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
