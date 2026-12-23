import { isTauriRuntime } from '../lib/platform';
import { waChatAvatar } from '../lib/tauri/wa';
import { isAccountResetState } from './account-reset';
import { onSaverChange } from './background-saver';

const CACHE_LIMIT = 512;
const cache = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();
let epoch = 0;

function remember(jid: string, png: string | null): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(jid, png);
}

// Las filas montadas guardan su avatar; el resto se vuelve a pedir al sidecar.
onSaverChange((saving) => { if (saving) cache.clear(); });

/** Olvida las fotos y descarta las que aún estaban en camino. */
export function clearChatAvatars(): void {
  epoch += 1;
  cache.clear();
  pending.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) clearChatAvatars();
  });
  window.addEventListener('wa-state-change', (event) => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (isAccountResetState(state)) clearChatAvatars();
  });
}

function validDataUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('data:image/') ? value : null;
}

/** Pide la miniatura del avatar una sola vez; en demo o error devuelve null. */
export function loadChatAvatar(jid: string): Promise<string | null> {
  if (!jid || !isTauriRuntime()) return Promise.resolve(null);
  if (cache.has(jid)) return Promise.resolve(cache.get(jid) ?? null);
  const inFlight = pending.get(jid);
  if (inFlight) return inFlight;
  const started = epoch;
  const request: Promise<string | null> = waChatAvatar(jid)
    .then((result) => {
      if (started !== epoch) return null;
      const png = validDataUrl(result?.png);
      remember(jid, png);
      return png;
    })
    .catch(() => null)
    .finally(() => {
      if (pending.get(jid) === request) pending.delete(jid);
    });
  pending.set(jid, request);
  return request;
}
