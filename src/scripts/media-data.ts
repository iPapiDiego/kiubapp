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
import { shellReady } from './data-state';
import { retryUntil } from './retry';

const PAGE_LIMIT = 100;
const MAX_PAGES = 5;
const GALLERY_KINDS: MediaKind[] = [
  'image',
  'video',
  'audio',
  'voice',
  'document',
  'sticker',
];
const THUMB_CACHE_LIMIT = 400;

let galleryCache: Promise<Message[]> | null = null;
let starredCache: Promise<Message[]> | null = null;
let chatMetaCache: Promise<Record<string, ChatMeta>> | null = null;
const thumbCache = new Map<string, string | null>();
const thumbPending = new Map<string, Promise<string | null>>();
let cacheGeneration = accountGeneration();

/** Vacía las cachés dependientes de la cuenta y revoca URLs de objeto guardadas. */
export function clearMediaCaches(): void {
  galleryCache = null;
  starredCache = null;
  chatMetaCache = null;
  for (const value of thumbCache.values()) revokeObjectUrl(value);
  thumbCache.clear();
  thumbPending.clear();
  cacheGeneration = accountGeneration();
}

function syncAccountCaches(): void {
  if (cacheGeneration !== accountGeneration()) clearMediaCaches();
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
  if (path === 'gallery') {
    return import('../../tests/fixtures/gallery.json?raw').then((mod) =>
      readMessages((mod as { default?: unknown }).default ?? mod),
    );
  }
  return import('../../tests/fixtures/starred.json?raw').then((mod) =>
    readMessages((mod as { default?: unknown }).default ?? mod),
  );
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

async function pagesFromSidecar(
  load: (before: string | null) => Promise<GalleryResult>,
): Promise<Message[]> {
  const messages: Message[] = [];
  const seen = new Set<string>();
  let before: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await load(before);
    for (const item of result?.items ?? []) {
      const message = item?.message;
      if (!message || seen.has(message.id)) continue;
      seen.add(message.id);
      messages.push(message);
    }
    if (!result?.next_before || result.next_before === before) break;
    before = result.next_before;
  }
  return messages;
}

async function fetchGalleryNative(): Promise<Message[]> {
  const params = (before: string | null): GalleryParams => ({
    kinds: GALLERY_KINDS,
    chat_jid: null,
    before,
    limit: PAGE_LIMIT,
  });
  return pagesFromSidecar((before) => waGalleryList(params(before)));
}

async function fetchStarredNative(): Promise<Message[]> {
  return pagesFromSidecar((before) => waStarredList({ before, limit: PAGE_LIMIT }));
}

/** Lista de multimedia para Galería; en demo se usan fixtures inventados. */
export function loadGallery(force = false): Promise<Message[]> {
  syncAccountCaches();
  if (!force && galleryCache) return galleryCache;
  const generation = accountGeneration();
  const load = () => (isTauriRuntime() ? fetchGalleryNative() : demoFixture('gallery'));
  let request: Promise<Message[]>;
  request = retryUntil(load, {
    isCancelled: () => generation !== accountGeneration() || !isShellReady(),
  }).catch((): Message[] => {
    if (galleryCache === request) galleryCache = null;
    return [];
  });
  galleryCache = request;
  return request;
}

/** Lista de mensajes destacados; en demo se usan fixtures inventados. */
export function loadStarred(force = false): Promise<Message[]> {
  syncAccountCaches();
  if (!force && starredCache) return starredCache;
  const generation = accountGeneration();
  const load = () => (isTauriRuntime() ? fetchStarredNative() : demoFixture('starred'));
  let request: Promise<Message[]>;
  request = retryUntil(load, {
    isCancelled: () => generation !== accountGeneration() || !isShellReady(),
  }).catch((): Message[] => {
    if (starredCache === request) starredCache = null;
    return [];
  });
  starredCache = request;
  return request;
}

async function fetchChatMetaNative(): Promise<Record<string, ChatMeta>> {
  const map: Record<string, ChatMeta> = {};
  const requests = [false, true].map((archived) =>
    waChatsList({ filter: 'all', archived, query: '', limit: 200, cursor: null }),
  );
  for (const result of await Promise.all(requests)) {
    for (const chat of result?.chats ?? []) {
      map[chat.jid] = { name: chat.name, kind: normalizeChatKind(chat.kind) };
    }
  }
  return map;
}

/** Nombres de conversación para carpetas; caché compartida entre vistas. */
export function loadChatMeta(force = false): Promise<Record<string, ChatMeta>> {
  syncAccountCaches();
  if (!force && chatMetaCache) return chatMetaCache;
  const generation = accountGeneration();
  const load = (): Promise<Record<string, ChatMeta>> =>
    isTauriRuntime()
      ? fetchChatMetaNative()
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

/** Pide la miniatura nativa una sola vez; en demo o error devuelve null. */
export function loadMessageThumb(chatJid: string, messageId: string): Promise<string | null> {
  syncAccountCaches();
  if (!isTauriRuntime()) return Promise.resolve(null);
  const key = `${chatJid}:${messageId}`;
  if (thumbCache.has(key)) return Promise.resolve(thumbCache.get(key) ?? null);
  const inFlight = thumbPending.get(key);
  if (inFlight) return inFlight;
  const generation = accountGeneration();
  const request = waMessageThumb(chatJid, messageId)
    .then((result) => {
      if (generation !== accountGeneration()) return null;
      const png = validImageData(result?.png);
      rememberThumb(key, png);
      return png;
    })
    .catch(() => null)
    .finally(() => {
      if (generation === accountGeneration()) thumbPending.delete(key);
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
