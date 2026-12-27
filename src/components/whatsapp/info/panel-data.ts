import { waGalleryList, waStarredList } from '../../../lib/tauri/wa';
import { loadChatAvatar, subscribeAvatarRefresh } from '../../../scripts/chat-avatar';
import { loadFullAvatar } from '../../../scripts/chat-media-viewer';
import type { GalleryResult } from '../../../types/wa';

export interface PhotoDeps {
  thumb(jid: string): Promise<string | null>;
  full(jid: string): Promise<string | null>;
  /** Avisa de un cambio (o retirada) de foto para volver a pedir sin quedarse con la vieja. */
  subscribe?(jid: string, listener: () => void): () => void;
}

/**
 * Muestra la miniatura que ya tenemos y la cambia por la foto grande cuando llega.
 * `full` indica si es la grande. Si ninguna existe no avisa y quedan las iniciales.
 * Al cambiar la foto no se vacía la anterior: se sustituye cuando llega la nueva.
 */
export function loadPanelPhoto(
  jid: string,
  onphoto: (url: string, full: boolean) => void,
  deps: PhotoDeps = { thumb: loadChatAvatar, full: loadFullAvatar, subscribe: subscribeAvatarRefresh },
): () => void {
  let cancelled = false;
  let generation = 0;
  let hadFull = false;
  let unsubscribe: () => void = () => {};

  function loadCurrent(): void {
    const gen = ++generation;
    let thumbDone = false;
    let thumbOk = false;
    let thumbUrl: string | null = null;
    let fullDone = false;
    let fullOk = false;
    let fullUrl: string | null = null;
    const alive = (): boolean => !cancelled && gen === generation;
    void deps.thumb(jid).then((url) => {
      if (!alive()) return;
      thumbDone = true;
      thumbOk = true;
      thumbUrl = url;
      if (fullDone && fullOk) {
        if (!fullUrl) {
          hadFull = false;
          if (thumbUrl) onphoto(thumbUrl, false);
          else onphoto('', false);
        }
      } else if (thumbUrl && !hadFull && !fullUrl) {
        onphoto(thumbUrl, false);
      }
    }, () => {
      if (!alive()) return;
      thumbDone = true;
      thumbOk = false;
      if (fullDone && fullOk && !fullUrl) {
        hadFull = false;
        onphoto('', false);
      }
    });
    void deps.full(jid).then((url) => {
      if (!alive()) return;
      fullDone = true;
      fullOk = true;
      fullUrl = url;
      if (fullUrl) {
        hadFull = true;
        onphoto(fullUrl, true);
      } else if (thumbDone) {
        hadFull = false;
        if (thumbOk && thumbUrl) onphoto(thumbUrl, false);
        else onphoto('', false);
      }
    }, () => {
      if (!alive()) return;
      fullDone = true;
      fullOk = false;
    });
  }

  loadCurrent();
  if (deps.subscribe) {
    unsubscribe = deps.subscribe(jid, () => {
      if (!cancelled) loadCurrent();
    });
  }
  return () => {
    cancelled = true;
    generation += 1;
    unsubscribe();
  };
}

type PageLoader = (chatJid: string, before: string | null) => Promise<GalleryResult>;

export interface LocalCountsDeps { media: PageLoader; starred: PageLoader }

const local: LocalCountsDeps = {
  media: (chat_jid, before) => waGalleryList({ kinds: ['image', 'video'], chat_jid, before, limit: 100 }),
  starred: (chat_jid, before) => waStarredList({ chat_jid, before, limit: 100 }),
};

async function countAll(jid: string, load: PageLoader): Promise<number | null> {
  try {
    let total = 0;
    let before: string | null = null;
    do {
      const page: GalleryResult = await load(jid, before);
      total += page.items.length;
      before = page.next_before;
    } while (before !== null);
    return total;
  } catch {
    return null;
  }
}

/** Números del panel desde la base local, para cuando chat_info falla; null = no disponible. */
export async function loadLocalCounts(
  jid: string,
  deps: LocalCountsDeps = local,
): Promise<{ media: number | null; starred: number | null }> {
  const [media, starred] = await Promise.all([countAll(jid, deps.media), countAll(jid, deps.starred)]);
  return { media, starred };
}
