import { accountGeneration, onAccountChange } from './account-reset';
import type { OutgoingLinkPreview } from '../types/wa';
import { firstLink } from './link-preview-logic';
import { readLinkPreviewPreference } from './link-preview-preference';
import { sendClearTimeout, sendNow, sendSetTimeout } from './undo-send';

/** Espera máxima al enviar un texto cuyo enlace aún está pidiendo su vista previa. */
export const LINK_PREVIEW_SEND_WAIT_MS = 2000;

interface LinkSendWait {
  promise: Promise<void>;
  resolve: () => void;
  timer: unknown;
  settled: boolean;
}
const linkSendWaits = new Map<string, Set<LinkSendWait>>();

/** Los envíos posteriores esperan solo mientras este chat tenga un enlace esperando su tarjeta. */
export function beginLinkSendWait(jid: string, startedAt: number): () => void {
  ensureLinkPreviewSession();
  let resolveWait!: () => void;
  const promise = new Promise<void>((resolve) => { resolveWait = resolve; });
  const wait: LinkSendWait = { promise, resolve: resolveWait, timer: null, settled: false };
  let waits = linkSendWaits.get(jid);
  if (!waits) { waits = new Set(); linkSendWaits.set(jid, waits); }
  waits.add(wait);
  const finish = (): void => {
    if (wait.settled) return;
    wait.settled = true;
    if (wait.timer !== null) { sendClearTimeout(wait.timer); wait.timer = null; }
    const current = linkSendWaits.get(jid);
    current?.delete(wait);
    if (current && current.size === 0) linkSendWaits.delete(jid);
    wait.resolve();
  };
  const remaining = Math.max(0, startedAt + LINK_PREVIEW_SEND_WAIT_MS - sendNow());
  wait.timer = sendSetTimeout(() => {
    if (wait.settled) return;
    // Deja pasar el plazo del propio texto antes de soltar a voz/sticker.
    wait.timer = sendSetTimeout(finish, 0);
  }, remaining);
  return finish;
}

/** Espera acotada para voz y envíos ricos; `null` si no hay enlace esperando en el chat. */
export function waitForPendingLinkSend(jid: string): Promise<void> | null {
  const waits = linkSendWaits.get(jid);
  if (!waits || waits.size === 0) return null;
  return Promise.all([...waits].map((wait) => wait.promise)).then(() => undefined);
}

function finishAllLinkSendWaits(): void {
  for (const waits of [...linkSendWaits.values()]) {
    for (const wait of [...waits]) {
      wait.settled = true;
      if (wait.timer !== null) { sendClearTimeout(wait.timer); wait.timer = null; }
      wait.resolve();
    }
  }
  linkSendWaits.clear();
}

/** Tarjetas visibles por chat, compartidas solo temporalmente con su envío inmediato. */
const outgoing = new Map<string, OutgoingLinkPreview>();
export function setOutgoingLinkPreview(jid: string, preview: OutgoingLinkPreview | null): void {
  if (!jid) return;
  if (preview) outgoing.set(jid, preview);
  else outgoing.delete(jid);
}
export function takeOutgoingLinkPreview(jid: string, text: string): OutgoingLinkPreview | null {
  const current = outgoing.get(jid);
  if (!current) return null;
  outgoing.delete(jid);
  return firstLink(text) === current.url ? current : null;
}

interface PendingEntry {
  jid: string;
  url: string;
  requestId: string;
  generation: number;
  claimed: boolean;
  settled: boolean;
  promise: Promise<OutgoingLinkPreview | null>;
  resolve: (preview: OutgoingLinkPreview | null) => void;
  cancelBackend: () => void;
}

/** Petición de vista previa aún en curso, compartida entre el compositor y su envío. */
export interface PendingLinkPreview {
  readonly jid: string;
  readonly url: string;
  readonly generation: number;
  readonly promise: Promise<OutgoingLinkPreview | null>;
  resolve(preview: OutgoingLinkPreview | null): void;
  cancel(): void;
  isClaimed(): boolean;
  isSettled(): boolean;
}

const pending = new Map<string, PendingEntry>();
const handles = new WeakMap<PendingEntry, PendingLinkPreview>();

function settleEntry(entry: PendingEntry, preview: OutgoingLinkPreview | null, canceled: boolean): void {
  if (entry.settled) return;
  entry.settled = true;
  pending.delete(entry.requestId);
  const valid = !canceled && entry.generation === accountGeneration() ? preview : null;
  entry.resolve(valid);
}

export function beginPendingLinkPreview(
  jid: string, url: string, requestId: string, cancelBackend: () => void,
): PendingLinkPreview {
  ensureLinkPreviewSession();
  let resolvePromise!: (preview: OutgoingLinkPreview | null) => void;
  const promise = new Promise<OutgoingLinkPreview | null>((resolve) => { resolvePromise = resolve; });
  const entry: PendingEntry = {
    jid, url, requestId, generation: accountGeneration(), claimed: false, settled: false,
    promise, resolve: resolvePromise, cancelBackend,
  };
  pending.set(requestId, entry);
  const handle: PendingLinkPreview = {
    jid, url, generation: entry.generation, promise,
    resolve(preview) { settleEntry(entry, preview, false); },
    cancel() {
      if (entry.settled) return;
      try { entry.cancelBackend(); } catch { /* La cancelación es best-effort. */ }
      settleEntry(entry, null, true);
    },
    isClaimed: () => entry.claimed,
    isSettled: () => entry.settled,
  };
  handles.set(entry, handle);
  return handle;
}

/** El envío reclama la petición en curso del primer enlace de su texto, si existe. */
export function claimPendingLinkPreview(jid: string, text: string): PendingLinkPreview | null {
  if (!jid || !text.trim() || !readLinkPreviewPreference()) return null;
  if (typeof document !== 'undefined' && document.documentElement?.dataset?.locked === 'true') return null;
  const url = firstLink(text);
  if (!url) return null;
  const generation = accountGeneration();
  let found: PendingEntry | null = null;
  for (const entry of pending.values()) {
    if (entry.jid === jid && entry.url === url && entry.generation === generation && !entry.settled && !entry.claimed) {
      found = entry;
    }
  }
  if (!found) return null;
  found.claimed = true;
  return handles.get(found) ?? null;
}

type CacheEntry = { preview: OutgoingLinkPreview | null; at: number };
const seen = new Map<string, CacheEntry>();
const dismissed = new Set<string>();
const keyFor = (jid: string, url: string) => `${jid}\0${url}`;
/** Conserva las decisiones solo en memoria al cambiar entre chats. */
export function cachedLinkPreview(jid: string, url: string): CacheEntry | undefined {
  const entry = seen.get(keyFor(jid, url));
  if (entry && Date.now() - entry.at < 9 * 60_000) return entry;
  seen.delete(keyFor(jid, url));
  return undefined;
}
export function rememberLinkPreview(jid: string, url: string, preview: OutgoingLinkPreview | null): void {
  if (seen.size >= 32) seen.delete(seen.keys().next().value!);
  seen.set(keyFor(jid, url), { preview, at: Date.now() });
}
export function dismissLinkPreview(jid: string, url: string): void { dismissed.add(keyFor(jid, url)); }
export function isLinkPreviewDismissed(jid: string, url: string): boolean { return dismissed.has(keyFor(jid, url)); }
export function clearLinkPreviewDraft(jid: string): void {
  for (const key of dismissed) if (key.startsWith(`${jid}\0`)) dismissed.delete(key);
}
export function clearLinkPreviewSession(): void {
  seen.clear(); dismissed.clear(); outgoing.clear(); finishAllLinkSendWaits();
  for (const entry of [...pending.values()]) {
    if (entry.settled) continue;
    try { entry.cancelBackend(); } catch { /* La cancelación es best-effort. */ }
    settleEntry(entry, null, true);
  }
  pending.clear();
}

let listening = false;
/** Las limpiezas de cuenta y bloqueo siguen activas aunque el compositor esté desmontado. */
export function ensureLinkPreviewSession(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  onAccountChange((change) => { if (change.type === 'reset') clearLinkPreviewSession(); });
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) clearLinkPreviewSession();
  });
}
