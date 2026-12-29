import type { MediaSource, Message } from '../types/wa';

/** Límite de tamaño para descargar sola la foto original en tarjetas. */
export const PHOTO_AUTO_MAX_BYTES = 5 * 1024 * 1024;
/** Descargas simultáneas máximas de fotos en tarjetas. */
export const PHOTO_AUTO_MAX_CONCURRENT = 3;

export type PhotoSourceLoader = (message: Message, shouldStart: () => boolean) => Promise<MediaSource | null>;

export interface PhotoThumbQueueOptions {
  /** Descarga la fuente real; normalmente envuelve `openMediaSource`. */
  load: PhotoSourceLoader;
  maxBytes?: number;
  maxConcurrent?: number;
  /** Si devuelve false no se llama al cargador (por ejemplo, sin conexión). */
  isOnline?: () => boolean;
  /** Límite compartido con la conversación para cada foto. */
  retryDelay?: (message: Message) => number | null;
}

export interface PhotoThumbQueueSnapshot {
  active: number;
  waiting: number;
  cached: number;
  failed: number;
}

/** Solo fotos con tamaño conocido y hasta el límite se descargan solas. */
export function isPhotoAutoDownload(
  message: Message,
  maxBytes: number = PHOTO_AUTO_MAX_BYTES,
): boolean {
  if (message.kind !== 'image' || !message.media) return false;
  const size = message.media.size;
  return Number.isFinite(size) && size > 0 && size <= maxBytes;
}

/** Clave interna efímera; nunca se registra ni se expone en logs. */
export function photoThumbKey(message: Pick<Message, 'chat_jid' | 'id'>): string {
  return `${message.chat_jid}:${message.id}`;
}

interface Job {
  key: string;
  message: Message;
  resolve: (url: string | null) => void;
  cancelled: boolean;
}

interface PendingEntry {
  job: Job;
  promise: Promise<string | null>;
}

function revokeIfBlob(url: string): void {
  if (!url.startsWith('blob:')) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

/**
 * Cola acotada de miniaturas reales para tarjetas visibles.
 * Deduplica por mensaje y limita a tres intentos automáticos con espera creciente.
 */
export class PhotoThumbQueue {
  readonly #load: PhotoSourceLoader;
  readonly #maxBytes: number;
  readonly #maxConcurrent: number;
  readonly #isOnline: () => boolean;
  readonly #retryDelay: (message: Message) => number | null;
  #cache = new Map<string, string>();
  #failed = new Map<string, { count: number; next: number; error?: unknown }>();
  #retryWake: ReturnType<typeof setTimeout> | undefined;
  #pending = new Map<string, PendingEntry>();
  #waiting: Job[] = [];
  #active = new Set<Job>();
  /** Activos que esperan al teléfono y ya no ocupan plaza. */
  #released = new Set<Job>();
  #generation = 0;

  constructor(options: PhotoThumbQueueOptions) {
    this.#load = options.load;
    this.#maxBytes = options.maxBytes ?? PHOTO_AUTO_MAX_BYTES;
    const limit = Math.floor(options.maxConcurrent ?? PHOTO_AUTO_MAX_CONCURRENT);
    this.#maxConcurrent = Math.max(1, Number.isFinite(limit) ? limit : 1);
    this.#isOnline = options.isOnline ?? (() => true);
    this.#retryDelay = options.retryDelay ?? (() => 0);
  }

  /** URL ya cargada en memoria, si existe. */
  peek(message: Message): string | null {
    return this.#cache.get(photoThumbKey(message)) ?? null;
  }

  /** Último error efímero, sin registrar datos del mensaje. */
  failure(message: Message): unknown {
    return this.#failed.get(photoThumbKey(message))?.error;
  }

  /** Estado interno útil para pruebas; no contiene ids ni rutas. */
  snapshot(): PhotoThumbQueueSnapshot {
    return {
      active: this.#active.size,
      waiting: this.#waiting.length,
      cached: this.#cache.size,
      failed: this.#failed.size,
    };
  }

  /**
   * Pide la foto real de una tarjeta. Resuelve null si no aplica, no hay conexión,
   * falla, se cancela antes de empezar o agotó sus intentos.
   */
  enqueue(message: Message): Promise<string | null> {
    if (!isPhotoAutoDownload(message, this.#maxBytes)) return Promise.resolve(null);
    const key = photoThumbKey(message);
    const cached = this.#cache.get(key);
    if (cached) return Promise.resolve(cached);
    if ((this.#failed.get(key)?.count ?? 0) >= 3 || this.#retryDelay(message) === null) return Promise.resolve(null);
    const existing = this.#pending.get(key);
    if (existing) return existing.promise;
    if (!this.#isOnline()) return Promise.resolve(null);
    let resolve!: (url: string | null) => void;
    const promise = new Promise<string | null>((done) => {
      resolve = done;
    });
    const job: Job = { key, message, resolve, cancelled: false };
    this.#pending.set(key, { job, promise });
    this.#waiting.push(job);
    this.#pump();
    return promise;
  }

  /**
   * Quita de la cola una tarjeta que salió de pantalla o desmontó su sección.
   * Las descargas ya iniciadas terminan y quedan en caché; las pendientes no empiezan.
   */
  cancel(message: Message): void {
    const key = photoThumbKey(message);
    const entry = this.#pending.get(key);
    if (!entry) return;
    const { job } = entry;
    if (this.#active.has(job)) {
      job.cancelled = true;
      this.#pending.delete(key);
      job.resolve(null);
      return;
    }
    job.cancelled = true;
    this.#pending.delete(key);
    const index = this.#waiting.indexOf(job);
    if (index >= 0) this.#waiting.splice(index, 1);
    job.resolve(null);
  }

  /** Libera la plaza de una descarga que pasó a esperar al teléfono (clave `chat:id`). */
  release(key: string): void {
    for (const job of this.#active) {
      if (job.key === key) this.#released.add(job);
    }
    this.#pump();
  }

  /** Olvida la URL en caché de una tarjeta (por ejemplo si el archivo ya no existe). */
  forget(message: Message): void {
    const key = photoThumbKey(message);
    const cached = this.#cache.get(key);
    if (cached) {
      this.#cache.delete(key);
      revokeIfBlob(cached);
    }
    this.#failed.delete(key);
  }

  /** Olvida todo lo guardado o en cola de un chat (por ejemplo al vaciarlo). */
  forgetChat(chatJid: string): void {
    const prefix = `${chatJid}:`;
    for (const [key, cached] of [...this.#cache]) {
      if (!key.startsWith(prefix)) continue;
      this.#cache.delete(key);
      revokeIfBlob(cached);
    }
    for (const key of [...this.#failed.keys()]) if (key.startsWith(prefix)) this.#failed.delete(key);
    for (const entry of [...this.#pending.values()]) {
      if (entry.job.key.startsWith(prefix)) this.cancel(entry.job.message);
    }
  }

  /** Vacía cola, caché en memoria y fallos; invalida respuestas en vuelo. */
  clear(): void {
    this.#generation += 1;
    if (this.#retryWake) clearTimeout(this.#retryWake);
    this.#retryWake = undefined;
    for (const job of this.#waiting) {
      job.cancelled = true;
      job.resolve(null);
    }
    this.#waiting = [];
    for (const { job } of this.#pending.values()) {
      if (!this.#active.has(job)) continue;
      job.cancelled = true;
      job.resolve(null);
    }
    this.#pending.clear();
    this.#active.clear();
    this.#released.clear();
    for (const url of this.#cache.values()) revokeIfBlob(url);
    this.#cache.clear();
    this.#failed.clear();
  }

  #pump(): void {
    if (this.#retryWake) clearTimeout(this.#retryWake);
    this.#retryWake = undefined;
    if (!this.#isOnline()) { this.#dropWaiting(); return; }
    let earliest = Infinity;
    while (this.#active.size - this.#released.size < this.#maxConcurrent && this.#waiting.length > 0) {
      const now = Date.now();
      for (const job of [...this.#waiting]) {
        if (this.#retryDelay(job.message) !== null) continue;
        this.#waiting.splice(this.#waiting.indexOf(job), 1);
        this.#pending.delete(job.key);
        job.resolve(null);
      }
      const due = (job: Job): number => Math.max(this.#failed.get(job.key)?.next ?? 0, now + (this.#retryDelay(job.message) ?? 0));
      const index = this.#waiting.findIndex((job) => due(job) <= now);
      if (index < 0) {
        for (const job of this.#waiting) earliest = Math.min(earliest, due(job));
        break;
      }
      const [job] = this.#waiting.splice(index, 1);
      if (job && !job.cancelled) this.#start(job);
    }
    if (Number.isFinite(earliest)) this.#retryWake = setTimeout(() => this.#pump(), Math.max(0, earliest - Date.now()));
  }

  #markFailed(key: string, error?: unknown): void {
    const count = (this.#failed.get(key)?.count ?? 0) + 1;
    this.#failed.set(key, { count, next: Date.now() + 1000 * 2 ** (count - 1), error });
  }

  #dropWaiting(): void {
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const job of waiting) {
      if (job.cancelled) continue;
      job.cancelled = true;
      const entry = this.#pending.get(job.key);
      if (entry?.job === job) this.#pending.delete(job.key);
      job.resolve(null);
    }
  }

  #start(job: Job): void {
    const entry = this.#pending.get(job.key);
    if (!entry || entry.job !== job) return;
    this.#active.add(job);
    const generation = this.#generation;
    Promise.resolve()
      .then(() => this.#load(job.message, () => !job.cancelled && generation === this.#generation))
      .then(
        (source) => {
          if (generation !== this.#generation || job.cancelled) return;
          const url =
            typeof source?.url === 'string' && source.url.length > 0 ? source.url : null;
          if (url) {
            this.#cache.set(job.key, url);
            this.#failed.delete(job.key);
          } else if (this.#isOnline()) {
            this.#markFailed(job.key);
          }
          this.#finish(job, url);
        },
        (error: unknown) => {
          if (generation !== this.#generation || job.cancelled) return;
          if (this.#isOnline()) this.#markFailed(job.key, error);
          this.#finish(job, null);
        },
      )
      .finally(() => {
        this.#released.delete(job);
        if (this.#active.delete(job)) this.#pump();
      });
  }

  #finish(job: Job, url: string | null): void {
    const entry = this.#pending.get(job.key);
    if (entry?.job === job) this.#pending.delete(job.key);
    job.resolve(url);
  }
}
