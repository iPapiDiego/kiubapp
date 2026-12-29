import type { GalleryResult, Message } from '../types/wa';

export interface MediaPageSnapshot {
  readonly messages: readonly Message[];
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: boolean;
  readonly loadedOnce: boolean;
}

export type MediaPageLoader = (before: string | null) => Promise<GalleryResult>;

export const EMPTY_MEDIA_PAGE: MediaPageSnapshot = Object.freeze({
  messages: Object.freeze([]) as readonly Message[],
  hasMore: false,
  loading: false,
  loadingMore: false,
  error: false,
  loadedOnce: false,
});

/**
 * Paginador de una lista de multimedia o destacados: primera página, páginas
 * siguientes sin tope fijo, deduplicado por id, descarte de respuestas viejas,
 * error con reintento y corte por bloqueo/cambio de cuenta.
 */
export class MediaPager {
  readonly #load: MediaPageLoader;
  readonly #notify: (snapshot: MediaPageSnapshot) => void;
  #messages: readonly Message[] = [];
  #seen = new Set<string>();
  #cursor: string | null = null;
  #hasMore = false;
  #loading = false;
  #loadingMore = false;
  #error = false;
  #loadedOnce = false;
  #query = '';
  #firstToken = 0;
  #moreToken = 0;
  #disposed = false;
  #refreshToken = 0;
  #refreshing: Promise<boolean> | null = null;
  /** Filtros de chat vaciado: también se aplican a páginas pedidas antes del aviso. */
  #excluded: ((message: Message) => boolean)[] = [];

  constructor(load: MediaPageLoader, notify?: (snapshot: MediaPageSnapshot) => void) {
    this.#load = load;
    this.#notify = notify ?? (() => {});
  }

  get snapshot(): MediaPageSnapshot {
    return {
      messages: this.#messages,
      hasMore: this.#hasMore,
      loading: this.#loading,
      loadingMore: this.#loadingMore,
      error: this.#error,
      loadedOnce: this.#loadedOnce,
    };
  }

  #emit(): void {
    if (!this.#disposed) this.#notify(this.snapshot);
  }

  /**
   * Cambia el filtro, chat o búsqueda activos. Las páginas siguientes en vuelo
   * pertenecen a la vista anterior y se descartan; lo ya cargado se conserva.
   */
  setQuery(query: string): void {
    if (this.#disposed || query === this.#query) return;
    this.#query = query;
    this.#firstToken += 1;
    this.#moreToken += 1;
    const hadTransientState = this.#loading || this.#loadingMore || this.#error;
    this.#loading = false;
    this.#loadingMore = false;
    this.#error = false;
    if (hadTransientState) this.#emit();
  }

  /** Carga la primera página y reinicia el listado (sin tope de páginas). */
  async loadFirst(): Promise<void> {
    if (this.#disposed) return;
    const token = ++this.#firstToken;
    this.#moreToken += 1;
    this.#cancelRefresh();
    this.#messages = [];
    this.#seen = new Set();
    this.#cursor = null;
    this.#hasMore = false;
    this.#loading = true;
    this.#loadingMore = false;
    this.#error = false;
    this.#loadedOnce = false;
    this.#emit();
    try {
      const result = await this.#load(null);
      if (this.#disposed || token !== this.#firstToken) return;
      this.#apply(result, null);
      this.#loadedOnce = true;
      this.#loading = false;
      this.#emit();
    } catch {
      if (this.#disposed || token !== this.#firstToken) return;
      this.#loading = false;
      this.#error = true;
      this.#emit();
    }
  }

  /** Carga la página siguiente al acercarse al final; nunca duplica ni repite en bucle. */
  async loadMore(): Promise<void> {
    if (this.#disposed || this.#loading || this.#loadingMore || this.#error || !this.#hasMore
      || this.#refreshing) {
      return;
    }
    const before = this.#cursor;
    if (before === null) {
      this.#hasMore = false;
      this.#emit();
      return;
    }
    const token = ++this.#moreToken;
    this.#loadingMore = true;
    this.#emit();
    try {
      const result = await this.#load(before);
      if (this.#disposed || token !== this.#moreToken) return;
      this.#apply(result, before);
      this.#loadingMore = false;
      this.#emit();
    } catch {
      if (this.#disposed || token !== this.#moreToken) return;
      this.#loadingMore = false;
      this.#error = true;
      this.#emit();
    }
  }

  /**
   * Relee por detrás tantas páginas como ya se veían y las cambia de golpe; la lista
   * nunca se vacía y un fallo deja lo anterior. Resuelve true si se actualizó.
   */
  refresh(): Promise<boolean> {
    if (this.#disposed) return Promise.resolve(false);
    if (!this.#loadedOnce) {
      if (this.#loading) return Promise.resolve(false);
      return this.loadFirst().then(() => this.#loadedOnce);
    }
    if (this.#refreshing) return this.#refreshing;
    const request: Promise<boolean> = this.#revalidate().finally(() => {
      if (this.#refreshing === request) this.#refreshing = null;
    });
    this.#refreshing = request;
    return request;
  }

  async #revalidate(): Promise<boolean> {
    const token = ++this.#refreshToken;
    const wanted = this.#messages.length;
    this.#moreToken += 1;
    if (this.#loadingMore) {
      this.#loadingMore = false;
      this.#emit();
    }
    const seen = new Set<string>();
    const messages: Message[] = [];
    let cursor: string | null = null;
    try {
      do {
        const result: GalleryResult = await this.#load(cursor);
        if (this.#disposed || token !== this.#refreshToken) return false;
        for (const item of Array.isArray(result?.items) ? result.items : []) {
          const message = item?.message;
          if (!message || typeof message.id !== 'string' || seen.has(message.id)) continue;
          seen.add(message.id);
          if (this.#isExcluded(message)) continue;
          messages.push(message);
        }
        const next: string | null = result?.next_before || null;
        cursor = next === cursor ? null : next;
      } while (cursor !== null && messages.length < wanted);
    } catch {
      return false;
    }
    this.#messages = messages;
    this.#seen = seen;
    this.#cursor = cursor;
    this.#hasMore = cursor !== null;
    this.#error = false;
    this.#emit();
    return true;
  }

  #cancelRefresh(): void {
    this.#refreshToken += 1;
    this.#refreshing = null;
  }

  #isExcluded(message: Message): boolean {
    return this.#excluded.some((filter) => filter(message));
  }

  /** Reintenta la primera página si falló al entrar o la página siguiente si falló al bajar. */
  async retry(): Promise<void> {
    if (this.#disposed) return;
    if (!this.#loadedOnce && !this.#loading) {
      await this.loadFirst();
      return;
    }
    if (!this.#hasMore || this.#loading || this.#loadingMore) return;
    this.#error = false;
    this.#emit();
    await this.loadMore();
  }

  /**
   * Quita de la página en memoria los mensajes que cumplan el filtro (chat vaciado)
   * y lo conserva para filtrar también las respuestas que se pidieron antes.
   */
  removeMatching(shouldRemove: (message: Message) => boolean): void {
    if (this.#disposed) return;
    this.#excluded.push(shouldRemove);
    const kept = this.#messages.filter((message) => !shouldRemove(message));
    if (kept.length === this.#messages.length) return;
    this.#messages = kept;
    this.#seen = new Set(kept.map((message) => message.id));
    this.#emit();
  }

  /** Vacía el estado para bloquear o cambiar de cuenta, e invalida respuestas en vuelo. */
  reset(): void {
    if (this.#disposed) return;
    this.#firstToken += 1;
    this.#moreToken += 1;
    this.#cancelRefresh();
    this.#excluded = [];
    this.#messages = [];
    this.#seen = new Set();
    this.#cursor = null;
    this.#hasMore = false;
    this.#loading = false;
    this.#loadingMore = false;
    this.#error = false;
    this.#loadedOnce = false;
    this.#emit();
  }

  /** Invalida pendientes y deja el paginador sin notificar al desmontar la vista. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#firstToken += 1;
    this.#moreToken += 1;
    this.#cancelRefresh();
    this.#excluded = [];
    this.#messages = [];
    this.#seen.clear();
  }

  #apply(result: GalleryResult, before: string | null): void {
    const items = Array.isArray(result?.items) ? result.items : [];
    const added: Message[] = [];
    for (const item of items) {
      const message = item?.message;
      if (!message || typeof message.id !== 'string' || this.#seen.has(message.id)
        || this.#isExcluded(message)) continue;
      this.#seen.add(message.id);
      added.push(message);
    }
    if (added.length > 0) this.#messages = [...this.#messages, ...added];
    const next =
      typeof result?.next_before === 'string' && result.next_before.length > 0
        ? result.next_before
        : null;
    if (next === null || next === before) {
      this.#hasMore = false;
      this.#cursor = null;
    } else {
      this.#hasMore = true;
      this.#cursor = next;
    }
  }
}
