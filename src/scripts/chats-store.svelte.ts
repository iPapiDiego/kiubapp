import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Chat, PresenceEvent, SyncProgressEvent } from '../types/wa';
import { removeChat, upsertChat } from './chats-logic';
import { fetchAllChats } from './chats-data';

type PresenceMap = Record<string, { typing: boolean; online: boolean | null }>;

/** Estado reactivo y eventos de la lista; separado de la vista para mantenerla corta. */
export function createChatsStore(native: boolean) {
  let activeChats = $state<Chat[]>([]);
  let archivedChats = $state<Chat[]>([]);
  let presence = $state<PresenceMap>({});
  let syncPercent = $state<number | null>(null);
  let connected = $state(!native);
  let locked = $state(false);
  let loaded = $state(false);
  let revision = 0;

  const unreadTotal = $derived(
    activeChats.reduce((sum, chat) => sum + (chat.unread || 0), 0),
  );

  $effect(() => {
    window.dispatchEvent(new CustomEvent('chats-unread-total', { detail: unreadTotal }));
    const badge = document.querySelector<HTMLElement>('#rail-unread');
    if (badge) {
      const count = unreadTotal > 0 ? Math.floor(unreadTotal) : 0;
      badge.hidden = count === 0;
      badge.textContent = count > 99 ? '99+' : String(count);
    }
  });

  function clearData(): void {
    revision += 1;
    activeChats = [];
    archivedChats = [];
    presence = {};
    loaded = false;
  }

  async function refresh(): Promise<void> {
    if (locked || (native && !connected)) return;
    const current = ++revision;
    loaded = false;
    try {
      const [active, archived] = await Promise.all([
        fetchAllChats(false),
        fetchAllChats(true),
      ]);
      if (current !== revision) return;
      activeChats = active;
      archivedChats = archived;
    } catch {
      if (current === revision) {
        activeChats = [];
        archivedChats = [];
      }
    } finally {
      if (current === revision) loaded = true;
    }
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

  function updatePresence(event: PresenceEvent): void {
    presence = {
      ...presence,
      [event.jid]: { typing: event.typing === true, online: event.online ?? null },
    };
  }

  function updateSync(percent: number): void {
    syncPercent = Math.min(100, Math.max(0, percent));
  }

  function start(): () => void {
    if (native) {
      connected = document.documentElement.dataset.waState === 'connected';
      locked = document.documentElement.dataset.locked !== 'false';
    } else {
      connected = true;
      locked = false;
    }
    const onState = (event: Event): void => {
      const detail = (event as CustomEvent<{ state?: string }>).detail;
      const next = detail?.state === 'connected';
      if (next === connected) return;
      connected = next;
      if (connected) void refresh();
      else clearData();
    };
    const onLock = (event: Event): void => {
      const detail = (event as CustomEvent<{ locked?: boolean }>).detail;
      const nextLocked = detail?.locked !== false;
      if (nextLocked === locked) return;
      locked = nextLocked;
      if (locked) clearData();
      else void refresh();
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
      const blocked = (): boolean => locked || !connected;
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
    void refresh();
    return () => {
      disposed = true;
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
    refresh,
    start,
  };
}
