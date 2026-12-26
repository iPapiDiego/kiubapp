import type { MentionEntry, OutgoingText } from './mentions-compose';
import { MentionDraftStore, toSendText } from './mentions-compose';

/** Borradores con menciones de todos los chats abiertos en esta sesión. */
export const mentionDrafts = new MentionDraftStore(500);

const outgoing = new Map<string, { text: string; mentions: string[] }>();

/** Convierte el borrador visible de un chat antes de enviarlo (textos y pies). */
export function outgoingFromDraft(chatJid: string, displayText: string): OutgoingText {
  if (!chatJid) return { text: displayText, mentions: [] };
  return toSendText(displayText, mentionDrafts.load(chatJid, displayText));
}

/**
 * Entrega las menciones al envío inmediato que sigue en el mismo chat. El
 * controlador las toma una sola vez y las conserva en su cola de salida.
 */
export function rememberOutgoingMentions(
  chatJid: string, displayText: string, entries: readonly MentionEntry[],
): OutgoingText {
  const sent = toSendText(displayText, entries);
  if (!chatJid) return sent;
  if (sent.mentions.length > 0) outgoing.set(chatJid, { text: sent.text, mentions: sent.mentions });
  else outgoing.delete(chatJid);
  return sent;
}

export function takeOutgoingMentions(chatJid: string, rawText: string): string[] {
  const item = outgoing.get(chatJid);
  if (!item) return [];
  outgoing.delete(chatJid);
  return item.text === rawText ? item.mentions : [];
}

export function clearMentionDrafts(chatJid?: string): void {
  if (chatJid === undefined) { mentionDrafts.clearAll(); outgoing.clear(); }
  else { mentionDrafts.clear(chatJid); outgoing.delete(chatJid); }
}
