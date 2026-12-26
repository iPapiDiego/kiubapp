import type { Participant } from '../types/people';
import { fold, memberName } from './people-logic';

/** Mismo tope que `resolve_mentions` y el protocolo del sidecar. */
export const MAX_MENTIONS = 50;
const MAX_QUERY = 40;
const PERSON_JID = /^([0-9]{5,20})@(s\.whatsapp\.net|lid)$/;

/** Una mención ya elegida: el tramo visible y la persona exacta que representa. */
export interface MentionEntry {
  start: number;
  end: number;
  jid: string;
  label: string;
}

export interface MentionQuery { start: number; query: string }

export interface MentionSelection {
  text: string;
  caret: number;
  entries: MentionEntry[];
}

export interface OutgoingText { text: string; mentions: string[] }

export function mentionLabel(member: Pick<Participant, 'name' | 'me'>): string {
  return `@${memberName(member)}`;
}

/** Número visible para distinguir a dos personas con el mismo nombre. */
export function mentionSecondary(member: Participant): string {
  if (member.me) return '';
  const name = member.name?.trim() ?? '';
  const phone = member.phone?.trim() ?? '';
  if (phone) return samePhoneNumber(name, phone) ? '' : phone;
  const user = member.jid.split('@')[0] ?? '';
  return user && user !== name && user !== memberName(member) && !samePhoneNumber(name, user) ? user : '';
}

/** True si el nombre visible ya es el mismo número que se quiere mostrar debajo. */
function samePhoneNumber(name: string, value: string): boolean {
  if (!name) return false;
  if (name === value) return true;
  const compact = (text: string): string => text.replace(/[\s+().-]/g, '');
  const left = compact(name);
  return /^\d+$/.test(left) && left === compact(value);
}

/** Busca `@consulta` al inicio o tras un espacio, sin espacios dentro. */
export function findMentionQuery(text: string, caret: number, enabled: boolean): MentionQuery | null {
  if (!enabled || caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!match) return null;
  const prefix = match[1] ?? '';
  const query = match[2] ?? '';
  if (query.length > MAX_QUERY) return null;
  return { start: before.length - match[0].length + prefix.length, query };
}

/** Nombre (sin tildes) o número del teléfono/JID/LID; dirección, nunca mensaje. */
export function filterMentionMembers(members: readonly Participant[], query: string): Participant[] {
  const candidates = members.filter((member) => !member.me);
  const needle = fold(query.trim());
  if (!needle) return [...candidates];
  const digits = needle.replace(/[\s+()-]/g, '');
  const numeric = digits.length > 0 && /^\d+$/.test(digits);
  return candidates.filter((member) => {
    if (fold(memberName(member)).includes(needle)) return true;
    if (!numeric) return false;
    return [member.phone, member.jid, member.alias].some((value) => {
      if (!value) return false;
      const user = value.includes('@') ? (value.split('@')[0] ?? '') : value;
      return user.replace(/\D/g, '').includes(digits);
    });
  });
}

export function moveMentionIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return ((current + delta) % count + count) % count;
}

export interface MentionListAnchor { left: number; top: number; width: number }
export interface MentionListViewport { width: number; height: number }
export interface MentionListPlacement { left: number; width: number; bottom: number; maxHeight: number }

const LIST_MARGIN = 8;
const LIST_GAP = 8;
const LIST_MIN_WIDTH = 220;
const LIST_MAX_WIDTH = 360;
const LIST_MAX_HEIGHT = 256;

/**
 * Apoya la lista justo encima del contenedor completo del compositor (no solo del
 * formulario) y reduce su altura máxima al hueco libre para no salirse de la pantalla.
 */
export function mentionListPlacement(
  anchor: MentionListAnchor,
  viewport: MentionListViewport,
  maxHeight = LIST_MAX_HEIGHT,
): MentionListPlacement {
  const availableWidth = Math.max(0, viewport.width - LIST_MARGIN * 2);
  const width = Math.max(0, Math.min(LIST_MAX_WIDTH, Math.max(LIST_MIN_WIDTH, anchor.width), availableWidth));
  const maxLeft = Math.max(LIST_MARGIN, viewport.width - width - LIST_MARGIN);
  const left = Math.min(Math.max(anchor.left, LIST_MARGIN), maxLeft);
  const spaceAbove = Math.max(0, anchor.top - LIST_GAP - LIST_MARGIN);
  const preferredBottom = viewport.height - anchor.top + LIST_GAP;
  const bottom = Math.min(Math.max(preferredBottom, LIST_MARGIN), Math.max(LIST_MARGIN, viewport.height - LIST_MARGIN));
  return { left, width, bottom, maxHeight: Math.max(0, Math.min(maxHeight, spaceAbove)) };
}

function validEntries(text: string, entries: readonly MentionEntry[]): MentionEntry[] {
  return entries
    .filter((entry) => {
      if (entry.start < 0 || entry.end > text.length || entry.start >= entry.end
        || text.slice(entry.start, entry.end) !== entry.label) return false;
      const before = entry.start > 0 ? text[entry.start - 1]! : '';
      const after = entry.end < text.length ? text[entry.end]! : '';
      return !/[\p{L}\p{N}@._]/u.test(before) && !/[\p{L}\p{N}_@]/u.test(after);
    })
    .sort((a, b) => a.start - b.start);
}

/** Reajusta las menciones tras editar el texto; si se toca su tramo, deja de contar. */
export function updateMentionEntries(
  entries: readonly MentionEntry[], previousText: string, nextText: string,
): MentionEntry[] {
  if (previousText === nextText) return validEntries(nextText, entries);
  const min = Math.min(previousText.length, nextText.length);
  let prefix = 0;
  while (prefix < min && previousText[prefix] === nextText[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < min - prefix && previousText[previousText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]) suffix += 1;
  const editStart = prefix;
  const editEnd = previousText.length - suffix;
  const inserted = nextText.length - suffix - editStart;
  const next: MentionEntry[] = [];
  for (const entry of entries) {
    if (editStart === editEnd) {
      if (editStart > entry.start && editStart < entry.end) continue;
      if (editStart <= entry.start) next.push({ ...entry, start: entry.start + inserted, end: entry.end + inserted });
      else next.push(entry);
      continue;
    }
    if (editStart < entry.end && editEnd > entry.start) continue;
    if (editEnd <= entry.start) next.push({ ...entry, start: entry.start + inserted, end: entry.end + inserted });
    else next.push(entry);
  }
  return validEntries(nextText, next);
}

/** Sustituye `@consulta` por el nombre visible y registra la persona elegida. */
export function applyMentionSelection(
  text: string, queryStart: number, queryEnd: number, member: Participant,
  entries: readonly MentionEntry[],
): MentionSelection {
  const label = mentionLabel(member);
  const nextText = `${text.slice(0, queryStart)}${label} ${text.slice(queryEnd)}`;
  const delta = nextText.length - text.length;
  const kept: MentionEntry[] = [];
  for (const entry of entries) {
    if (queryEnd > queryStart) {
      if (queryStart < entry.end && queryEnd > entry.start) continue;
    } else {
      if (queryStart > entry.start && queryStart < entry.end) continue;
    }
    if (queryEnd <= entry.start) kept.push({ ...entry, start: entry.start + delta, end: entry.end + delta });
    else kept.push(entry);
  }
  kept.push({ start: queryStart, end: queryStart + label.length, jid: member.jid, label });
  kept.sort((a, b) => a.start - b.start);
  return { text: nextText, caret: queryStart + label.length + 1, entries: validEntries(nextText, kept) };
}

/**
 * Texto real para WhatsApp: cada mención visible pasa a `@<usuario>` y a su JID.
 * Se valida otra vez el tramo para no enviar menciones borradas o cambiadas.
 */
export function toSendText(text: string, entries: readonly MentionEntry[]): OutgoingText {
  const ordered = validEntries(text, entries);
  const mentions: string[] = [];
  const seen = new Set<string>();
  let output = '';
  let cursor = 0;
  for (const entry of ordered) {
    if (entry.start < cursor) continue;
    const match = PERSON_JID.exec(entry.jid);
    if (!match) continue;
    output += `${text.slice(cursor, entry.start)}@${match[1]}`;
    if (!seen.has(entry.jid)) {
      seen.add(entry.jid);
      mentions.push(entry.jid);
    }
    cursor = entry.end;
  }
  output += text.slice(cursor);
  return { text: output, mentions };
}

/** Borradores con menciones por chat; acotado para no crecer sin límite. */
export class MentionDraftStore {
  private drafts = new Map<string, { text: string; entries: MentionEntry[] }>();

  constructor(private limit = 32) {}

  get size(): number { return this.drafts.size; }

  save(chatJid: string, text: string, entries: readonly MentionEntry[]): void {
    if (!chatJid) return;
    this.drafts.delete(chatJid);
    if (!text) return;
    this.drafts.set(chatJid, { text, entries: validEntries(text, entries) });
    while (this.drafts.size > this.limit) {
      const oldest = this.drafts.keys().next().value;
      if (oldest === undefined) break;
      this.drafts.delete(oldest);
    }
  }

  load(chatJid: string, text: string): MentionEntry[] {
    const draft = this.drafts.get(chatJid);
    if (!draft || draft.text !== text) return [];
    return validEntries(text, draft.entries);
  }

  clear(chatJid: string): void { this.drafts.delete(chatJid); }
  clearAll(): void { this.drafts.clear(); }
}
