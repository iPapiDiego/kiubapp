import { isTauriRuntime } from '../lib/platform';
import type { GalleryResult, MediaSource, Message } from '../types/wa';

const PAGE = 60;

export interface ChatMediaViewerState {
  /** URL que este navegador puso en el visor; si el visor muestra otra, no aplica. */
  url: string | null;
  hasPrev: boolean;
  hasNext: boolean;
  canSave: boolean;
  busy: boolean;
  error: string;
}

export interface ChatMediaViewerDeps {
  list(chatJid: string, before: string | null): Promise<GalleryResult>;
  source(message: Message): Promise<MediaSource | null>;
  avatar(jid: string): Promise<string | null>;
  show(source: MediaSource, alt: string): Promise<void>;
  /** URL visible ahora en el visor, o null si está cerrado. */
  shownUrl(): Promise<string | null>;
  save(message: Message): Promise<boolean>;
  canSave: boolean;
}

const IDLE: ChatMediaViewerState = { url: null, hasPrev: false, hasNext: false, canSave: false, busy: false, error: '' };

function altFor(message: Message): string {
  return message.caption || (message.kind === 'video' ? 'Video' : 'Foto');
}

/**
 * Visor con anterior/siguiente sobre la multimedia de un chat. La lista llega de
 * más reciente a más antigua: "anterior" es más antigua. Cumple el contrato de store.
 */
export function createChatMediaViewer(deps: ChatMediaViewerDeps) {
  let state = IDLE;
  let items: Message[] = [];
  let next: string | null = null;
  let index = 0;
  let jid = '';
  let ticket = 0;
  const listeners = new Set<(value: ChatMediaViewerState) => void>();

  function set(patch: Partial<ChatMediaViewerState>): void {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  }

  async function loadMore(token: number): Promise<void> {
    const page = await deps.list(jid, next);
    if (token !== ticket) return;
    items = [...items, ...page.items.map((item) => item.message)];
    next = page.next_before;
  }

  async function present(at: number, token: number, previous: string | null): Promise<void> {
    const message = items[at];
    if (!message) return;
    const source = await deps.source(message);
    if (token !== ticket) return;
    // El usuario cerró el visor o abrió otra cosa mientras descargaba.
    if (previous !== null && (await deps.shownUrl()) !== previous) return set({ busy: false });
    if (!source) return set({ busy: false, error: 'No se pudo abrir el archivo.' });
    index = at;
    await deps.show(source, altFor(message));
    set({
      url: source.url, busy: false, error: '', canSave: deps.canSave,
      hasPrev: index < items.length - 1 || next !== null, hasNext: index > 0,
    });
  }

  async function run(work: (token: number) => Promise<void>): Promise<void> {
    const token = ++ticket;
    set({ busy: true, error: '' });
    try {
      await work(token);
    } catch {
      if (token === ticket) set({ busy: false, error: 'No se pudo abrir el archivo.' });
    }
  }

  return {
    subscribe(listener: (value: ChatMediaViewerState) => void): () => void {
      listeners.add(listener);
      listener(state);
      return () => { listeners.delete(listener); };
    },
    /** Abre un archivo de la multimedia del chat. */
    openMedia(chatJid: string, messageId: string): Promise<void> {
      return run(async (token) => {
        jid = chatJid;
        items = [];
        next = null;
        do await loadMore(token);
        while (token === ticket && next !== null && !items.some((m) => m.id === messageId));
        const at = items.findIndex((m) => m.id === messageId);
        if (token !== ticket) return;
        if (at < 0) return set({ busy: false, error: 'No se pudo abrir el archivo.' });
        await present(at, token, null);
      });
    },
    /** -1 va a la anterior (más antigua), 1 a la siguiente. */
    step(direction: -1 | 1): Promise<void> {
      if (state.busy || (direction < 0 ? !state.hasPrev : !state.hasNext)) return Promise.resolve();
      const previous = state.url;
      return run(async (token) => {
        const target = index - direction;
        if (target >= items.length && next !== null) await loadMore(token);
        if (token !== ticket) return;
        if (!items[target]) return set({ busy: false, hasPrev: false });
        await present(target, token, previous);
      });
    },
    /** Foto de perfil grande: sin flechas ni Guardar como (no hay comando para ello). */
    openPhoto(chatJid: string, name: string): Promise<void> {
      return run(async (token) => {
        const url = await deps.avatar(chatJid);
        if (token !== ticket) return;
        if (!url) return set({ ...IDLE, error: 'No hay foto disponible.' });
        set({ ...IDLE });
        await deps.show({ url, mime: 'image/png' }, name);
      });
    },
    async save(): Promise<void> {
      const message = items[index];
      if (!message || !state.canSave) return;
      await deps.save(message);
    },
  };
}

/** Multimedia de ejemplo para el navegador: la del chat o, si no tiene, la general. */
export async function demoChatMedia(chatJid: string): Promise<Message[]> {
  const { loadGalleryPage } = await import('./media-data');
  const all = (await loadGalleryPage(null)).items.map((item) => item.message)
    .filter((m) => m.kind === 'image' || m.kind === 'video');
  const gallery = all.filter((m) => m.chat_jid === chatJid);
  // Las fotos y videos de la conversación de ejemplo, para que «Ver» los encuentre.
  const { demoConversation } = await import('./conversation-demo');
  const shown = demoConversation({ jid: chatJid, name: '', kind: 'direct' }).messages
    .filter((m) => m.kind === 'image' || m.kind === 'video').reverse();
  const own = [...shown, ...gallery.filter((m) => !shown.some((s) => s.id === m.id))];
  return own.length ? own : all.slice(0, 18);
}

/** Página de fotos y videos de un chat (también la usan las miniaturas del panel). */
export async function listChatMedia(chatJid: string, before: string | null, limit = PAGE): Promise<GalleryResult> {
  if (!isTauriRuntime()) {
    return { items: (await demoChatMedia(chatJid)).map((message) => ({ message })), next_before: null };
  }
  const { waGalleryList } = await import('../lib/tauri/wa');
  return waGalleryList({ kinds: ['image', 'video'], chat_jid: chatJid, before, limit });
}

/** Foto de perfil grande; en demo, una imagen de ejemplo. */
export async function loadFullAvatar(jid: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    const { demoPreview } = await import('./media-preview');
    return demoPreview({ id: 'avatar', chat_jid: jid } as Message);
  }
  try {
    const { waChatAvatarFull } = await import('../lib/tauri/wa');
    const { png } = await waChatAvatarFull(jid);
    return png?.startsWith('data:image/') ? png : null;
  } catch {
    return null;
  }
}

export const chatMediaViewer = createChatMediaViewer({
  list: (jid, before) => listChatMedia(jid, before),
  async source(message) {
    if (!isTauriRuntime()) {
      const { demoPreview } = await import('./media-preview');
      return { url: demoPreview(message), mime: 'image/svg+xml' };
    }
    return (await import('./media-data')).openMediaSource(message.chat_jid, message.id);
  },
  avatar: loadFullAvatar,
  async show(source, alt) {
    (await import('./conversation-media-state.svelte')).openViewer(source, alt);
  },
  async shownUrl() {
    return (await import('./conversation-media-state.svelte')).mediaUi.viewer?.url ?? null;
  },
  async save(message) {
    return (await import('./media-data')).saveMediaAs(message.chat_jid, message.id);
  },
  canSave: isTauriRuntime(),
});
