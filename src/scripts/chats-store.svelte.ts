import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Chat, ChatsListResult, PresenceEvent, SyncProgressEvent } from '../types/wa';
import { isDirectPresenceJid, removeChat, sortChats, unarchiveChat, upsertChat } from './chats-logic';
import { fetchChatsPage } from './chats-data';
import { waChatsList, waLogout, waStatus } from '../lib/tauri/wa';
import {
  normalizeHistoryStatus, readHistoryDismissed, shouldResetDismissalOnState,
  shouldShowHistoryNotice, writeHistoryDismissed, type HistoryStatus,
} from './history-notice';
import { canShowData, showsConnectingNotice } from './data-state';
import { DEMO_PRESENCE } from './demo-chats';
import { retryUntil } from './retry';

type PresenceMap = Record<string, { typing: boolean; online: boolean | null }>;
const MAX_CHAT_PAGES = 50;

/** Estado reactivo y eventos de la lista; separado de la vista para mantenerla corta. */
export function createChatsStore(native: boolean) {
  let activeChats = $state<Chat[]>([]);
  let archivedChats = $state<Chat[]>([]);
  let contactResults = $state<Chat[]>([]);
  let presence = $state<PresenceMap>({});
  let syncPercent = $state<number | null>(null);
  let waState = $state<string | null>(native ? null : 'connected');
  let locked = $state(native);
  let loaded = $state(false);
  let archivedLoaded = $state(false);
  let history = $state<HistoryStatus | null>(null);
  let historyDismissed = $state(readHistoryDismissed());
  let revision = 0;
  let contactRevision = 0;

  const connected = $derived(waState === 'connected');
  const connecting = $derived(showsConnectingNotice(waState));
  const unreadTotal = $derived(
    activeChats.reduce((sum, chat) => sum + (chat.unread || 0), 0),
  );
  const historyNoticeVisible = $derived(
    shouldShowHistoryNotice({
      history, connected, loaded, syncPercent, dismissed: historyDismissed,
    }),
  );

  function loadHistoryStatus(): void {
    if (!native) return;
    void waStatus()
      .then((status) => {
        const value = normalizeHistoryStatus(status?.history);
        if (value) history = value;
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
      return true;
    } catch {
      return false;
    }
  }

  $effect(() => {
    window.dispatchEvent(new CustomEvent('chats-unread-total', { detail: unreadTotal }));
    const badge = document.querySelector<HTMLElement>('#rail-unread');
    if (badge) {
      const count = unreadTotal > 0 ? Math.floor(unreadTotal) : 0;
      badge.hidden = count === 0;
      badge.textContent = count > 99 ? '99+' : String(count);
    }
  });

  async function searchContacts(text: string): Promise<void> {
    const needle = text.trim();
    const current = ++contactRevision;
    if (!native || !needle) {
      contactResults = [];
      return;
    }
    try {
      const found: Chat[] = [];
      const seen = new Set<string>();
      let cursor: string | null = null;
      for (let page = 0; page < 4; page += 1) {
        const result = await waChatsList({
          filter: 'all',
          archived: false,
          query: needle.slice(0, 100),
          limit: 200,
          cursor,
        });
        for (const chat of result.chats) {
          if (!chat.contact_only || seen.has(chat.jid)) continue;
          seen.add(chat.jid);
          found.push(chat);
        }
        if (!result.next_cursor || result.next_cursor === cursor) break;
        cursor = result.next_cursor;
      }
      if (current === contactRevision) contactResults = found;
    } catch {
      if (current === contactRevision) contactResults = [];
    }
  }

  function clearData(): void {
    revision += 1;
    contactRevision += 1;
    activeChats = [];
    archivedChats = [];
    contactResults = [];
    presence = {};
    syncPercent = null;
    loaded = false;
    archivedLoaded = false;
  }

  function canLoad(current: number): boolean {
    return current === revision && !locked && (!native || canShowData(waState));
  }

  async function loadList(
    archived: boolean,
    current: number,
    previous: readonly Chat[],
  ): Promise<void> {
    const collected: Chat[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < MAX_CHAT_PAGES; page += 1) {
      let result: ChatsListResult;
      try {
        result = await retryUntil(() => fetchChatsPage(archived, cursor), {
          isCancelled: () => !canLoad(current),
        });
      } catch {
        return;
      }
      if (!canLoad(current)) return;
      for (const chat of result.chats) {
        if (!chat || typeof chat.jid !== 'string' || seen.has(chat.jid)) continue;
        seen.add(chat.jid);
        collected.push(chat);
      }
      const hasNext = Boolean(result.next_cursor && result.next_cursor !== cursor);
      let next = sortChats(collected);
      if (hasNext && previous.length > 0) {
        const rest = previous.filter((chat) => !seen.has(chat.jid));
        next = sortChats([...collected, ...rest]);
      }
      if (archived) {
        archivedChats = next;
        if (!archivedLoaded) archivedLoaded = true;
      } else {
        const firstLoad = !loaded;
        activeChats = next;
        loaded = true;
        if (firstLoad && native && waState === 'connected') loadHistoryStatus();
      }
      if (!hasNext) break;
      cursor = result.next_cursor;
    }
  }

  async function refresh(): Promise<void> {
    if (locked || (native && !canShowData(waState))) return;
    const current = ++revision;
    const previousActive = activeChats;
    const previousArchived = archivedChats;
    await Promise.allSettled([
      loadList(false, current, previousActive),
      loadList(true, current, previousArchived),
    ]);
  }

  function applyUpsert(chat: Chat): void {
    activeChats = chat.archived
      ? removeChat(activeChats, chat.jid)
      : upsertChat(activeChats, chat);
    archivedChats = chat.archived
      ? upsertChat(archivedChats, chat)
      : removeChat(archivedChats, chat.jid);
  }

  function removeJid(jid: string): void {
    activeChats = removeChat(activeChats, jid);
    archivedChats = removeChat(archivedChats, jid);
  }

  /** Saca el chat de archivados y lo muestra en la lista activa. */
  function unarchive(jid: string): boolean {
    const next = unarchiveChat(activeChats, archivedChats, jid);
    if (!next) return false;
    activeChats = next.active;
    archivedChats = next.archived;
    return true;
  }

  function updatePresence(event: PresenceEvent): void {
    const online = isDirectPresenceJid(event.jid) ? (event.online ?? null) : null;
    presence = {
      ...presence,
      [event.jid]: { typing: event.typing === true, online },
    };
  }

  function updateSync(percent: number): void {
    syncPercent = Math.min(100, Math.max(0, percent));
  }

  function start(): () => void {
    if (native) {
      waState = document.documentElement.dataset.waState ?? null;
      locked = document.documentElement.dataset.locked !== 'false';
    } else {
      waState = 'connected';
      locked = false;
      presence = { ...DEMO_PRESENCE };
    }
    const onState = (event: Event): void => {
      const detail = (event as CustomEvent<{ state?: string; history?: unknown }>).detail;
      const state = detail?.state;
      const reported = normalizeHistoryStatus(detail?.history);
      if (reported) history = reported;
      if (shouldResetDismissalOnState(state)) {
        historyDismissed = false;
        writeHistoryDismissed(false);
        if (state !== 'connected') history = null;
      }
      if (!native || typeof state !== 'string' || state === waState) return;
      const previous = waState;
      waState = state;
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
        listen<{ jid?: string }>('wa://chat-remove', ({ payload }) => {
          if (blocked() || typeof payload?.jid !== 'string') return;
          removeJid(payload.jid);
        }),
        listen<PresenceEvent>('wa://presence', ({ payload }) => {
          if (blocked() || !payload || typeof payload.jid !== 'string') return;
          updatePresence(payload);
        }),
        listen<SyncProgressEvent>('wa://sync-progress', ({ payload }) => {
          const value = Number(payload?.percent);
          if (Number.isFinite(value)) updateSync(value);
        }),
      ])
        .then((fns) => fns.forEach(addListener))
        .catch(() => {});
    }
    if (native) {
      if (!locked && canShowData(waState)) {
        loadHistoryStatus();
        void refresh();
      }
    } else {
      void refresh();
    }
    return () => {
      disposed = true;
      revision += 1;
      window.removeEventListener('wa-state-change', onState);
      window.removeEventListener('shell-lock-changed', onLock);
      listeners.forEach((unlisten) => unlisten());
    };
  }

  return {
    get activeChats() {
      return activeChats;
    },
    get archivedChats() {
      return archivedChats;
    },
    get archivedLoaded() {
      return archivedLoaded;
    },
    get contactResults() {
      return contactResults;
    },
    get presence() {
      return presence;
    },
    get syncPercent() {
      return syncPercent;
    },
    get unreadTotal() {
      return unreadTotal;
    },
    get loaded() {
      return loaded;
    },
    get connecting() {
      return connecting;
    },
    get historyNoticeVisible() {
      return historyNoticeVisible;
    },
    dismissHistory,
    relink,
    searchContacts,
    unarchive,
    refresh,
    start,
  };
}
