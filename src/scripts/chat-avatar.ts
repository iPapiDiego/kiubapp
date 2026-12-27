import { isTauriRuntime } from '../lib/platform';
import { waChatAvatar } from '../lib/tauri/wa';
import { onWaAvatarChanged } from '../lib/tauri/avatar';
import { isAccountResetState, revokeObjectUrl } from './account-reset';
import { onSaverChange } from './background-saver';

const CACHE_LIMIT = 512;
const cache = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();
const tickets = new Map<string, number>();
const subscribers = new Map<string, Set<(png: string | null) => void>>();
const refreshListeners = new Map<string, Set<() => void>>();
const anyUpdated = new Set<(jid: string, png: string | null) => void>();
let epoch = 0;
let listening = false;
let globals = false;

function validDataUrl(value: unknown): string | null {
  return typeof value === 'string' && (value.startsWith('data:image/') || value.startsWith('blob:'))
    ? value : null;
}

function notify(jid: string, png: string | null): void {
  for (const listener of [...(subscribers.get(jid) ?? [])]) listener(png);
  for (const listener of [...anyUpdated]) listener(jid, png);
}

function remember(jid: string, png: string | null): void {
  const had = cache.has(jid);
  const previous = had ? cache.get(jid) ?? null : null;
  cache.delete(jid);
  cache.set(jid, png);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const value = cache.get(oldest) ?? null;
    cache.delete(oldest);
    if (value) revokeObjectUrl(value);
  }
  notify(jid, png);
  if (had && previous && previous !== png) revokeObjectUrl(previous);
}

function refreshSubscribed(): void {
  for (const jid of subscribers.keys()) {
    if (!cache.has(jid) && !pending.has(jid)) void loadChatAvatar(jid);
  }
}

function ensureGlobals(): void {
  if (globals || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  globals = true;
  window.addEventListener('shell-lock-changed', (event) => {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) clearChatAvatars();
    else refreshSubscribed();
  });
  window.addEventListener('wa-state-change', (event) => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (isAccountResetState(state)) clearChatAvatars();
  });
  onSaverChange((saving) => {
    // En ahorro solo se suelta lo que nadie está mostrando; lo visible se conserva sin avisar.
    if (saving) releaseUnusedChatAvatars();
    else refreshSubscribed();
  });
}

function ensureListener(): void {
  if (typeof document === 'undefined') return;
  ensureGlobals();
  if (listening || !isTauriRuntime()) return;
  listening = true;
  try {
    const subscription = onWaAvatarChanged(({ jid }) => {
      if (typeof jid === 'string' && jid) void handleAvatarChanged(jid);
    });
    void Promise.resolve(subscription).catch(() => { listening = false; });
  } catch {
    listening = false;
  }
}

async function handleAvatarChanged(jid: string): Promise<void> {
  if (!jid) return;
  void refreshAvatar(jid);
  for (const listener of [...(refreshListeners.get(jid) ?? [])]) listener();
}

function requestAvatar(jid: string, refresh: boolean): Promise<string | null> {
  const started = epoch;
  const ticket = (tickets.get(jid) ?? 0) + 1;
  tickets.set(jid, ticket);
  const request: Promise<string | null> = waChatAvatar(jid)
    .then((result) => {
      if (started !== epoch || tickets.get(jid) !== ticket) return null;
      const png = validDataUrl(result?.png);
      remember(jid, png);
      return png;
    })
    .catch(() => {
      if (started !== epoch || tickets.get(jid) !== ticket) return null;
      // Un fallo de refresco conserva la foto anterior; uno inicial no inventa nada.
      if (refresh && cache.has(jid)) return cache.get(jid) ?? null;
      return null;
    })
    .finally(() => {
      if (pending.get(jid) === request) pending.delete(jid);
    });
  pending.set(jid, request);
  return request;
}

function refreshAvatar(jid: string): Promise<string | null> {
  if (!jid || !isTauriRuntime()) return Promise.resolve(null);
  return requestAvatar(jid, true);
}

function isShown(jid: string): boolean {
  return (subscribers.get(jid)?.size ?? 0) > 0 || (refreshListeners.get(jid)?.size ?? 0) > 0;
}

/**
 * Ahorro en segundo plano: suelta solo las fotos sin suscriptores (nadie las muestra),
 * sin avisar a nadie. Lo visible sigue en memoria y no se vuelve a pedir al volver.
 */
export function releaseUnusedChatAvatars(): void {
  for (const [jid, value] of [...cache]) {
    if (isShown(jid)) continue;
    cache.delete(jid);
    if (value) revokeObjectUrl(value);
  }
  for (const jid of [...pending.keys()]) {
    if (isShown(jid)) continue;
    pending.delete(jid);
    tickets.set(jid, (tickets.get(jid) ?? 0) + 1);
  }
}

/** Olvida las fotos y descarta las que aún estaban en camino. */
export function clearChatAvatars(): void {
  epoch += 1;
  const values = [...cache.values()];
  const jids = new Set<string>([
    ...cache.keys(), ...subscribers.keys(), ...refreshListeners.keys(),
  ]);
  cache.clear();
  pending.clear();
  tickets.clear();
  for (const value of values) revokeObjectUrl(value);
  for (const jid of jids) notify(jid, null);
}

/** Pide la miniatura del avatar una sola vez; en demo o error devuelve null. */
export function loadChatAvatar(jid: string): Promise<string | null> {
  ensureListener();
  if (!jid || !isTauriRuntime()) return Promise.resolve(null);
  const inFlight = pending.get(jid);
  if (inFlight) return inFlight;
  if (cache.has(jid)) return Promise.resolve(cache.get(jid) ?? null);
  return requestAvatar(jid, false);
}

/**
 * Escucha cambios de la foto (incluida la retirada: null) para un JID.
 * Si ya hay valor en memoria lo entrega al momento; no abre oyentes del evento nativo.
 */
export function subscribeChatAvatar(
  jid: string,
  listener: (png: string | null) => void,
): () => void {
  ensureListener();
  if (!jid) return () => {};
  if (cache.has(jid)) listener(cache.get(jid) ?? null);
  const set = subscribers.get(jid) ?? new Set<(png: string | null) => void>();
  set.add(listener);
  subscribers.set(jid, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) subscribers.delete(jid);
  };
}

/** Avisa cuando el sidecar detecta un cambio de foto para refrescar también la grande. */
export function subscribeAvatarRefresh(jid: string, listener: () => void): () => void {
  ensureListener();
  if (!jid) return () => {};
  const set = refreshListeners.get(jid) ?? new Set<() => void>();
  set.add(listener);
  refreshListeners.set(jid, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) refreshListeners.delete(jid);
  };
}

/** Cambios publicados de cualquier foto (para invalidar colas de autores). */
export function onChatAvatarUpdated(listener: (jid: string, png: string | null) => void): () => void {
  anyUpdated.add(listener);
  return () => { anyUpdated.delete(listener); };
}

ensureListener();
