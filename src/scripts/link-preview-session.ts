import { onAccountChange } from './account-reset';
import type { OutgoingLinkPreview } from '../types/wa';
import { firstLink } from './link-preview-logic';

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
export function clearLinkPreviewSession(): void { seen.clear(); dismissed.clear(); outgoing.clear(); }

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
