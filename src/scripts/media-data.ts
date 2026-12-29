import { listen } from '@tauri-apps/api/event';
import { untrack } from 'svelte';
import { isTauriRuntime } from '../lib/platform';
import {
  waChatsList,
  waGalleryList,
  waMessageThumb,
  waMediaOpen,
  waMediaSaveAs,
  waStar,
  waStarredList,
} from '../lib/tauri/wa';
import type {
  Chat,
  GalleryParams,
  GalleryResult,
  MediaKind,
  MediaSource,
  Message,
} from '../types/wa';
import type { ChatMeta } from './media-logic';
import { normalizeChatKind } from './media-logic';
import { accountGeneration, revokeObjectUrl } from './account-reset';
import { CHATS_PAGE_LIMIT } from './chats-logic';
import { getChatsStore } from './chats-store.svelte';
import { shellReady } from './data-state';
import { isSidecarUnavailable } from './link-device-state';
import { PhotoThumbQueue } from './media-thumb-queue';
import { clearStickerCache, runPhotoDownload } from './conversation-media';
import { mediaUi } from './conversation-media-state.svelte';
import { markPhotoGone, onPhoneRequest, photoFailureStatus, photoRetryDelay, recordPhotoAttempt, type PhotoStatus } from './conversation-media-retry';
import { LoadCancelledError, retryUntil } from './retry';
import { onSaverChange } from './background-saver';

const MEDIA_PAGE_LIMIT = 100;
const MAX_CHAT_META_PAGES = 50;
const GALLERY_KINDS: MediaKind[] = [
  'image',
  'video',
  'audio',
  'voice',
  'document',
  'sticker',
];
const THUMB_CACHE_LIMIT = 400;

let chatMetaCache: Promise<Record<string, ChatMeta>> | null = null;
let chatMetaPending: Promise<Record<string, ChatMeta>> | null = null;
const thumbCache = new Map<string, string | null>();
const thumbPending = new Map<string, Promise<string | null>>();
let cacheGeneration = accountGeneration();
let mediaEpoch = 0;
const demoCache: { gallery?: Message[]; starred?: Message[] } = {};

function photoNetworkAvailable(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (typeof document === 'undefined') return true;
  const state = document.documentElement.dataset.waState;
  return !state || state === 'connected';
}

/** Las tarjetas pintan la vista previa; el visor vuelve a pedir el original. */
function asPreview(source: MediaSource): MediaSource {
  return source?.preview_url ? { ...source, url: source.preview_url } : source;
}

const photoQueue = new PhotoThumbQueue({
  load: (message, shouldStart) => runPhotoDownload(message, () => {
    if (!shouldStart() || photoRetryDelay(message) !== 0) return Promise.resolve(null);
    recordPhotoAttempt(message);
    return waMediaOpen(message.chat_jid, message.id).then(asPreview);
  }),
  isOnline: photoNetworkAvailable,
  retryDelay: photoRetryDelay,
});
onPhoneRequest((key) => photoQueue.release(key));

/** Pide la foto real de una tarjeta visible; la cola decide tamaño, conexión y límite. */
export function requestPhotoThumb(message: Message): Promise<string | null> {
  syncAccountCaches();
  return photoQueue.enqueue(message).finally(() => clearPhoneRetry(message));
}

/** Estado de una foto visible cuyo intento terminó sin URL. */
export function photoThumbFailure(message: Message): PhotoStatus {
  const status = photoFailureStatus(photoQueue.failure(message), photoNetworkAvailable());
  if (status === 'gone') markPhotoGone(message);
  return status;
}

/** Programa el siguiente intento automático de una tarjeta visible; devuelve cómo cancelarlo. */
export function schedulePhotoRetry(message: Message, run: () => void): () => void {
  const delay = photoRetryDelay(message);
  if (delay === null) return () => {};
  const timer = setTimeout(run, Math.max(1000, delay));
  return () => clearTimeout(timer);
}

/** Un intento iniciado por el usuario no consume el límite automático. */
export function retryPhotoThumb(message: Message): Promise<MediaSource> {
  return runPhotoDownload(message, () => waMediaOpen(message.chat_jid, message.id).then(asPreview))
    .catch((error: unknown) => {
      if (error === 'media_gone') markPhotoGone(message);
      throw error;
    })
    .finally(() => clearPhoneRetry(message));
}

function clearPhoneRetry(message: Message): void {
  const key = `${message.chat_jid}:${message.id}`;
  if (!mediaUi.retrying[key]) return;
  const next = { ...mediaUi.retrying };
  delete next[key];
  mediaUi.retrying = next;
}

/** Quita de la cola la tarjeta que salió de pantalla o cambió de sección. */
export function cancelPhotoThumb(message: Message): void {
  photoQueue.cancel(message);
}

/** URL real ya cargada en memoria para una tarjeta, si existe. */
export function peekPhotoThumb(message: Message): string | null {
  return photoQueue.peek(message);
}

/** Olvida la URL real de una tarjeta si falla al pintarse; no reintenta en bucle. */
export function forgetPhotoThumb(message: Message): void {
  photoQueue.forget(message);
}

/** Vacía la cola de miniaturas y las imágenes reales en memoria. */
export function clearPhotoThumbs(): void {
  photoQueue.clear();
}

/** Olvida descargas y URLs en memoria tras borrar la caché en disco. */
export function clearDownloadedMediaCaches(): void {
  mediaEpoch += 1;
  clearStickerCache();
  photoQueue.clear();
  for (const value of thumbCache.values()) revokeObjectUrl(value);
  thumbCache.clear();
  thumbPending.clear();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('wa-media-cache-cleared'));
  }
}

/** Olvida miniaturas y descargas en memoria de un chat al vaciarlo. */
export function forgetChatMediaCache(chatJid: string): void {
  const prefix = `${chatJid}:`;
  photoQueue.forgetChat(chatJid);
  for (const [key, value] of [...thumbCache]) {
    if (!key.startsWith(prefix)) continue;
    revokeObjectUrl(value);
    thumbCache.delete(key);
  }
  for (const key of [...thumbPending.keys()]) if (key.startsWith(prefix)) thumbPending.delete(key);
}

/** Vacía las cachés dependientes de la cuenta y revoca URLs de objeto guardadas. */
export function clearMediaCaches(): void {
  mediaEpoch += 1;
  clearStickerCache();
  chatMetaCache = null;
  chatMetaPending = null;
  photoQueue.clear();
  for (const value of thumbCache.values()) revokeObjectUrl(value);
  thumbCache.clear();
  thumbPending.clear();
  cacheGeneration = accountGeneration();
}

// En ahorro se sueltan las miniaturas en texto; las URL de objeto siguen en uso.
onSaverChange((saving) => {
  if (!saving) return;
  for (const [key, value] of thumbCache) if (!value?.startsWith('blob:')) thumbCache.delete(key);
});

function syncAccountCaches(): void {
  if (cacheGeneration !== accountGeneration()) clearMediaCaches();
}

if (typeof window !== 'undefined') {
  window.addEventListener('shell-lock-changed', (event) => {
    const detail = (event as CustomEvent<{ locked?: boolean }>).detail;
    if (detail?.locked !== false) clearMediaCaches();
  });
  window.addEventListener('wa-storage-cleared', clearDownloadedMediaCaches);
  if (isTauriRuntime()) {
    void listen('wa://media-cache-cleared', clearDownloadedMediaCaches).catch(() => {});
  }
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readMessages(raw: unknown): Message[] {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is Message =>
      Boolean(item) && typeof item === 'object' && typeof (item as Message).id === 'string',
  );
}

function demoFixture(path: 'gallery' | 'starred'): Promise<Message[]> {
  const cached = demoCache[path];
  if (cached) return Promise.resolve(cached);
  if (path === 'gallery') {
    return import('../../tests/fixtures/gallery.json?raw').then((mod) => {
      const list = readMessages((mod as { default?: unknown }).default ?? mod);
      demoCache.gallery = list;
      return list;
    });
  }
  return import('../../tests/fixtures/starred.json?raw').then((mod) => {
    const list = readMessages((mod as { default?: unknown }).default ?? mod);
    demoCache.starred = list;
    return list;
  });
}

function demoCursorOffset(before: string | null): number {
  if (before === null || !/^\d+$/.test(before)) return 0;
  const parsed = Number(before);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** En demo el mismo fixture se sirve por páginas de 100 para probar el scroll infinito. */
async function demoPage(
  path: 'gallery' | 'starred',
  before: string | null,
): Promise<GalleryResult> {
  const list = await demoFixture(path);
  const start = demoCursorOffset(before);
  const items = list
    .slice(start, start + MEDIA_PAGE_LIMIT)
    .map((message) => ({ message }));
  const next = start + MEDIA_PAGE_LIMIT < list.length ? String(start + MEDIA_PAGE_LIMIT) : null;
  return { items, next_before: next };
}

function readChatMeta(raw: unknown): Record<string, ChatMeta> {
  const parsed = parseJson(raw);
  const map: Record<string, ChatMeta> = {};
  if (!Array.isArray(parsed)) return map;
  for (const item of parsed as Partial<Chat>[]) {
    if (item && typeof item.jid === 'string' && typeof item.name === 'string') {
      map[item.jid] = { name: item.name, kind: normalizeChatKind(item.kind) };
    }
  }
  return map;
}

async function loadPage(
  generation: number,
  load: () => Promise<GalleryResult>,
): Promise<GalleryResult> {
  return retryUntil(load, {
    isCancelled: () => generation !== accountGeneration() || !isShellReady(),
    shouldRetry: (error) => isSidecarUnavailable(error),
    maxAttempts: 4,
  });
}

/** Primera página de Galería (y siguientes con el `before` devuelto); sin tope de páginas. */
export async function loadGalleryPage(before: string | null): Promise<GalleryResult> {
  syncAccountCaches();
  const generation = accountGeneration();
  const params: GalleryParams = {
    kinds: GALLERY_KINDS,
    chat_jid: null,
    before,
    limit: MEDIA_PAGE_LIMIT,
  };
  const load = (): Promise<GalleryResult> =>
    isTauriRuntime() ? waGalleryList(params) : demoPage('gallery', before);
  return loadPage(generation, load);
}

/** Primera página de Destacados (y siguientes con el `before` devuelto); sin tope de páginas. */
export async function loadStarredPage(before: string | null): Promise<GalleryResult> {
  syncAccountCaches();
  const generation = accountGeneration();
  const load = (): Promise<GalleryResult> =>
    isTauriRuntime()
      ? waStarredList({ before, limit: MEDIA_PAGE_LIMIT })
      : demoPage('starred', before);
  return loadPage(generation, load);
}

function chatMetaFromStore(): Record<string, ChatMeta> | null {
  // Se llama desde loadChatMeta dentro de $effect: leer el store sin suscribir el efecto.
  return untrack(() => {
    const store = getChatsStore(true);
    if (!store.loaded || !store.archivedLoaded) return null;
    const map: Record<string, ChatMeta> = {};
    const lists = [store.activeChats, store.archivedChats];
    if (store.channelsLoaded) lists.push(store.channelChats);
    if (store.communitiesLoaded) lists.push(store.communityChats);
    for (const chat of lists.flat()) {
      if (!chat || typeof chat.jid !== 'string') continue;
      map[chat.jid] = { name: chat.name, kind: normalizeChatKind(chat.kind) };
    }
    return map;
  });
}

async function fetchChatMetaNative(generation: number): Promise<Record<string, ChatMeta>> {
  const cancelled = () => generation !== accountGeneration() || !isShellReady();
  if (cancelled()) throw new LoadCancelledError();
  const cached = chatMetaFromStore();
  if (cached) return cached;
  const lists = await Promise.all([false, true].map(async (archived) => {
    const entries: Chat[] = [];
    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    for (let page = 0; page < MAX_CHAT_META_PAGES; page += 1) {
      if (cancelled()) throw new LoadCancelledError();
      const result = await waChatsList({
        filter: 'all',
        archived,
        query: '',
        limit: CHATS_PAGE_LIMIT,
        cursor,
      });
      if (cancelled()) throw new LoadCancelledError();
      for (const chat of result?.chats ?? []) {
        if (chat && typeof chat.jid === 'string') entries.push(chat);
      }
      const next = result?.next_cursor ?? null;
      if (!next || next === cursor || seenCursors.has(next)) break;
      seenCursors.add(next);
      cursor = next;
    }
    return entries;
  }));
  const map: Record<string, ChatMeta> = {};
  const seen = new Set<string>();
  for (const list of lists) {
    for (const chat of list) {
      if (seen.has(chat.jid)) continue;
      seen.add(chat.jid);
      map[chat.jid] = { name: chat.name, kind: normalizeChatKind(chat.kind) };
    }
  }
  return map;
}

/** Nombres de conversación para carpetas; caché compartida entre vistas. */
export function loadChatMeta(force = false): Promise<Record<string, ChatMeta>> {
  syncAccountCaches();
  if (!force && chatMetaCache) return chatMetaCache;
  // Galería y Destacados fuerzan a la vez: comparten la petición en vuelo.
  if (chatMetaPending) return chatMetaPending;
  const generation = accountGeneration();
  const load = (): Promise<Record<string, ChatMeta>> =>
    isTauriRuntime()
      ? fetchChatMetaNative(generation)
      : import('../../tests/fixtures/chats.json?raw').then((mod) =>
          readChatMeta((mod as { default?: unknown }).default ?? mod),
        );
  let request: Promise<Record<string, ChatMeta>>;
  request = retryUntil(load, {
    isCancelled: () => generation !== accountGeneration() || !isShellReady(),
  }).catch((): Record<string, ChatMeta> => {
    if (chatMetaCache === request) chatMetaCache = null;
    return {};
  });
  chatMetaCache = request;
  chatMetaPending = request;
  void request.finally(() => { if (chatMetaPending === request) chatMetaPending = null; });
  return request;
}

function rememberThumb(key: string, png: string | null): void {
  if (thumbCache.size >= THUMB_CACHE_LIMIT) {
    const oldest = thumbCache.keys().next().value;
    if (oldest !== undefined) {
      revokeObjectUrl(thumbCache.get(oldest));
      thumbCache.delete(oldest);
    }
  }
  thumbCache.set(key, png);
}

function validImageData(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('data:image/') ? value : null;
}

/** Pide la miniatura incrustada nativa una sola vez; en demo o error devuelve null. */
export function loadMessageThumb(chatJid: string, messageId: string): Promise<string | null> {
  syncAccountCaches();
  if (!isTauriRuntime()) return Promise.resolve(null);
  const key = `${chatJid}:${messageId}`;
  if (thumbCache.has(key)) return Promise.resolve(thumbCache.get(key) ?? null);
  const inFlight = thumbPending.get(key);
  if (inFlight) return inFlight;
  const generation = accountGeneration();
  const epoch = mediaEpoch;
  const request = waMessageThumb(chatJid, messageId)
    .then((result) => {
      if (generation !== accountGeneration() || epoch !== mediaEpoch) return null;
      const png = validImageData(result?.png);
      rememberThumb(key, png);
      return png;
    })
    .catch(() => null)
    .finally(() => {
      if (generation === accountGeneration() && epoch === mediaEpoch) thumbPending.delete(key);
    });
  thumbPending.set(key, request);
  return request;
}

export async function openMediaSource(
  chatJid: string,
  messageId: string,
): Promise<MediaSource | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await waMediaOpen(chatJid, messageId);
  } catch {
    return null;
  }
}

export async function saveMediaAs(chatJid: string, messageId: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    return await waMediaSaveAs(chatJid, messageId);
  } catch {
    return false;
  }
}

export async function setMessageStarred(
  chatJid: string,
  messageId: string,
  starred: boolean,
): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  try {
    await waStar(chatJid, messageId, starred);
    return true;
  } catch {
    return false;
  }
}

/** Navega a Chats y pide abrir la conversación asociada al mensaje. */
export function openChatInShell(chatJid: string): void {
  window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section: 'chats' } }));
  window.dispatchEvent(new CustomEvent('wa-chat-open', { detail: { chatJid } }));
}

/** Indica si el shell está desbloqueado y puede mostrar datos locales. */
export function isShellReady(): boolean {
  if (!isTauriRuntime()) return true;
  const data = document.documentElement.dataset;
  return shellReady(data.locked, data.waState);
}
