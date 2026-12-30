import type { Chat, ChatsListResult } from '../types/wa';
import { onWaStorage, waStorageStatus } from '../lib/tauri/wa-storage';
import { appendChatPage, setInboxIncomplete, type ChatBuckets } from './chats-logic';
import { fetchChannelsPage, fetchChatsPage, fetchCommunityChatsPage } from './chats-data';
import { canShowData } from './data-state';
import { retryUntil } from './retry';
import { normalizeStorageState } from './storage-gate';

export type BucketKind = keyof ChatBuckets;
const MAX_CHAT_PAGES = 50;
let storageReady: Promise<void> | null = null;

/** Espera al almacén listo (tras el llavero) antes de pedir chats al puente. */
function waitStorageReady(): Promise<void> {
  if (!storageReady) {
    storageReady = new Promise<void>((resolve) => {
      let settled = false;
      const finish = (raw: unknown): void => {
        if (settled || normalizeStorageState(raw).phase !== 'ready') return;
        settled = true;
        resolve();
      };
      void onWaStorage((state) => finish(state)).catch(() => {});
      void waStorageStatus()
        .then((state) => finish(state))
        .catch(() => {});
    });
  }
  return storageReady;
}

interface ChatPagesHost {
  native: boolean;
  getWaState: () => string | null;
  isLocked: () => boolean;
  getRevision: () => number;
  nextRevision: () => number;
  isLoaded: () => boolean;
  getBuckets: () => ChatBuckets;
  setBuckets: (value: ChatBuckets) => void;
  replay: (value: ChatBuckets) => ChatBuckets;
  beginJournal: () => () => void;
  onLoaded: (kind: BucketKind) => void;
  markReady: () => void;
}

/** Carga paginada de las cubetas de chats y su primera página incremental. */
export function createChatPages(host: ChatPagesHost) {
  function canLoad(current: number): boolean {
    return current === host.getRevision() && !host.isLocked()
      && (!host.native || canShowData(host.getWaState()));
  }

  function fetcher(kind: BucketKind) {
    if (kind === 'chats') return (cursor: string | null) => fetchChatsPage(false, cursor);
    if (kind === 'archived') return (cursor: string | null) => fetchChatsPage(true, cursor);
    if (kind === 'channels') return (cursor: string | null) => fetchChannelsPage(cursor);
    return (cursor: string | null) => fetchCommunityChatsPage(cursor);
  }

  function applyLoaded(kind: BucketKind, list: Chat[]): void {
    host.setBuckets(host.replay({ ...host.getBuckets(), [kind]: list }));
    host.onLoaded(kind);
  }

  /** Primera carga: pinta cada página al llegar sin reordenar lo ya visible. */
  function applyPartialPage(kind: BucketKind, page: Chat[]): void {
    const buckets = host.getBuckets();
    const list = kind === 'chats' ? appendChatPage(buckets.chats, page) : buckets[kind];
    host.setBuckets(host.replay({ ...buckets, [kind]: list }));
  }

  async function loadBucket(kind: BucketKind, current: number): Promise<void> {
    // Si la primera carga se reinicia con una página ya pintada, se conserva tal cual
    // hasta que la lista completa la sustituya (no se mezclan páginas nuevas).
    const incremental = kind === 'chats' && !host.isLoaded() && host.getBuckets().chats.length === 0;
    const collected: Chat[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    const fetchPage = fetcher(kind);
    if (host.native) {
      await waitStorageReady();
      if (!canLoad(current)) return;
    }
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
    if (host.isLocked() || (host.native && !canShowData(host.getWaState()))) {
      host.markReady();
      return;
    }
    const current = host.nextRevision();
    const end = host.beginJournal();
    if (!host.isLoaded()) {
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
      if (current === host.getRevision()) host.markReady();
    }
  }

  return { refresh, loadBucket };
}
