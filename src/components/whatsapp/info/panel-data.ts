import { waGalleryList, waStarredList } from '../../../lib/tauri/wa';
import { loadChatAvatar } from '../../../scripts/chat-avatar';
import { loadFullAvatar } from '../../../scripts/chat-media-viewer';
import type { GalleryResult } from '../../../types/wa';

export interface PhotoDeps {
  thumb(jid: string): Promise<string | null>;
  full(jid: string): Promise<string | null>;
}

/**
 * Muestra la miniatura que ya tenemos y la cambia por la foto grande cuando llega.
 * `full` indica si es la grande. Si ninguna existe no avisa y quedan las iniciales.
 */
export function loadPanelPhoto(
  jid: string,
  onphoto: (url: string, full: boolean) => void,
  deps: PhotoDeps = { thumb: loadChatAvatar, full: loadFullAvatar },
): void {
  let arrived = false;
  const ignore = (): void => {};
  void deps.thumb(jid).then((url) => { if (url && !arrived) onphoto(url, false); }, ignore);
  void deps.full(jid).then((url) => {
    if (!url) return;
    arrived = true;
    onphoto(url, true);
  }, ignore);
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
