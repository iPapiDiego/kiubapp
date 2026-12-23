import { listen } from '@tauri-apps/api/event';
import { waGalleryList, waStarredList } from '../../../lib/tauri/wa';
import type { GalleryResult, Message, MessageDeletedEvent } from '../../../types/wa';

export interface ChatCounts { media: number; starred: number }

export interface ChatCountsDeps {
  starred(chatJid: string, before: string | null): Promise<GalleryResult>;
  /** Fotos y videos más recientes del chat (consulta local). */
  media(chatJid: string): Promise<GalleryResult>;
  listen(onUpsert: (message: Message) => void, onDelete: (chatJid: string, id: string) => void): Promise<() => void>;
}

const native: ChatCountsDeps = {
  starred: (chat_jid, before) => waStarredList({ chat_jid, before, limit: 100 }),
  media: (chat_jid) => waGalleryList({ kinds: ['image', 'video'], chat_jid, before: null, limit: 100 }),
  async listen(onUpsert, onDelete) {
    const stops = await Promise.all([
      listen<{ message?: Message }>('wa://message-upsert', ({ payload }) => {
        if (payload?.message) onUpsert(payload.message);
      }),
      listen<MessageDeletedEvent>('wa://message-deleted', ({ payload }) => {
        if (payload) onDelete(payload.chat_jid, payload.id);
      }),
    ]);
    return () => stops.forEach((stop) => stop());
  },
};

const isFile = (message: Message): boolean => message.kind === 'image' || message.kind === 'video';

/**
 * Mantiene los números del panel con los eventos, sin sondeo ni volver a pedir chat_info.
 * `base` es lo que devolvió chat_info. Devuelve cómo dejar de escuchar.
 */
export function watchChatCounts(
  chatJid: string,
  base: ChatCounts,
  onchange: (counts: ChatCounts) => void,
  deps: ChatCountsDeps = native,
): () => void {
  let counts = { ...base };
  let stopped = false;
  let unlisten = (): void => {};
  const starred = new Set<string>();
  let starredReady = false;
  const files = new Set<string>();
  /** Fecha del archivo más reciente: lo anterior a ella ya estaba contado. */
  let since = 0;
  let queue: (() => void)[] | null = [];

  function publish(patch: Partial<ChatCounts>): void {
    if (stopped) return;
    counts = { ...counts, ...patch };
    onchange(counts);
  }

  function upsert(message: Message): void {
    if (message.chat_jid !== chatJid) return;
    if (starredReady) {
      if (message.starred) starred.add(message.id);
      else starred.delete(message.id);
      if (starred.size !== counts.starred) publish({ starred: starred.size });
    }
    if (!isFile(message)) return remove(message.id);
    if (files.has(message.id) || message.timestamp < since) return;
    files.add(message.id);
    publish({ media: counts.media + 1 });
  }

  function remove(id: string): void {
    if (files.delete(id)) publish({ media: Math.max(0, counts.media - 1) });
  }

  const run = (work: () => void): void => { if (queue) queue.push(work); else work(); };

  async function seed(): Promise<void> {
    unlisten = await deps.listen(
      (message) => run(() => upsert(message)),
      (jid, id) => run(() => {
        if (jid !== chatJid) return;
        if (starred.delete(id)) publish({ starred: starred.size });
        remove(id);
      }),
    );
    if (stopped) return unlisten();
    const [latest] = await Promise.all([deps.media(chatJid), (async () => {
      let before: string | null = null;
      do {
        const page: GalleryResult = await deps.starred(chatJid, before);
        page.items.forEach((item) => starred.add(item.message.id));
        before = page.next_before;
      } while (before !== null && !stopped);
      starredReady = true;
    })()]);
    latest.items.forEach(({ message }) => {
      files.add(message.id);
      since = Math.max(since, message.timestamp);
    });
    if (starredReady && starred.size !== counts.starred) publish({ starred: starred.size });
    const pending = queue ?? [];
    queue = null;
    pending.forEach((work) => work());
  }

  // Sin lista local los números se quedan como llegaron.
  void seed().catch(() => {});
  return () => {
    stopped = true;
    unlisten();
  };
}
