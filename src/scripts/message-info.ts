import { readReadReceipts } from './receipts-preference';
import { waMessageInfo } from '../lib/tauri/message-actions';
import { isTauriRuntime } from '../lib/platform';
import type { MessageInfo, MessageInfoEntry } from '../types/message-actions';
import type { Message } from '../types/wa';

export interface InfoSection { title: string; rows: { name: string; at: number }[] }

/** Cada persona figura en el paso más avanzado; la reproducción va aparte. */
export function infoSections(info: MessageInfo): InfoSection[] {
  const rows = (pick: (entry: MessageInfoEntry) => number, when: (entry: MessageInfoEntry) => boolean) =>
    info.entries.filter(when).map((entry) => ({ name: entry.name, at: pick(entry) }));
  const sections: InfoSection[] = [];
  if (info.voice) sections.push({ title: 'Reproducido', rows: rows((e) => e.played_at, (e) => e.played_at > 0) });
  if (!info.read_hidden) sections.push({ title: 'Leído', rows: rows((e) => e.read_at, (e) => e.read_at > 0) });
  sections.push({
    title: 'Entregado',
    rows: rows((e) => e.delivered_at, (e) => e.delivered_at > 0 && (info.read_hidden || e.read_at === 0)),
  });
  return sections;
}

export function infoTime(seconds: number): string {
  if (!seconds) return 'Sin hora';
  return new Date(seconds * 1000).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** En la demo se muestra un ejemplo fijo, sin datos reales. */
export function loadMessageInfo(message: Message): Promise<MessageInfo> {
  const read_receipts = readReadReceipts();
  if (isTauriRuntime()) return waMessageInfo({ chat_jid: message.chat_jid, message_id: message.id, read_receipts });
  const group = message.chat_jid.endsWith('@g.us');
  const at = Math.floor(message.timestamp);
  const hidden = !group && !read_receipts;
  const entry = (name: string, read: number): MessageInfoEntry => ({
    jid: name, name, delivered_at: at + 30, read_at: hidden ? 0 : read, played_at: message.kind === 'voice' && read ? read + 20 : 0,
  });
  return Promise.resolve({
    sent_at: at, status: message.status ?? 'sent', group, voice: message.kind === 'voice', read_hidden: hidden,
    complete: true, entries: group ? [entry('Ana Torres', at + 90), entry('Luis Vega', 0)] : [entry('Ana Torres', at + 90)],
  });
}
