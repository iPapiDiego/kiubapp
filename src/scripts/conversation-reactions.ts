import { waReact } from '../lib/tauri/wa';
import type { Message, Reaction, ReactionParams } from '../types/wa';
import { toggleMyReaction } from './conversation-logic';

/** Reacciones rápidas compartidas por la barra de reacciones y el menú del mensaje. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export const REACTION_OFFLINE_ERROR = 'Sin conexión. Conéctate a WhatsApp para enviar.';
export const REACTION_FAILED_ERROR = 'No se pudo enviar la reacción. Inténtalo de nuevo.';

/** Un mensaje eliminado, pendiente o fallido no admite responder, reaccionar ni destacar. */
export function isMessageActionable(message: Message): boolean {
  if (message.kind === 'deleted') return false;
  return message.status !== 'pending' && message.status !== 'failed';
}

/** Emoji de mi reacción actual o cadena vacía si no he reaccionado. */
export function myReactionEmoji(reactions: readonly Reaction[]): string {
  return reactions.find((reaction) => reaction.from_me)?.emoji ?? '';
}

/** Emoji que se envía a WhatsApp: elegir el mismo quita la reacción (cadena vacía). */
export function reactionWireEmoji(reactions: readonly Reaction[], emoji: string): string {
  const mine = myReactionEmoji(reactions);
  if (emoji === '' || (mine !== '' && mine === emoji)) return '';
  return emoji;
}

function cloneReactions(reactions: readonly Reaction[]): Reaction[] {
  return reactions.map((reaction) => ({ ...reaction }));
}

/** Compara el estado de reacciones por valor (las copias optimistas son inmutables). */
export function sameReactions(a: readonly Reaction[], b: readonly Reaction[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((reaction, index) => {
    const other = b[index];
    return other !== undefined
      && reaction.emoji === other.emoji
      && reaction.count === other.count
      && reaction.from_me === other.from_me;
  });
}

/** Intento optimista de reacción, con el token que lo identifica como el más reciente. */
export interface ReactionAttempt {
  chatJid: string;
  messageId: string;
  token: number;
  applied: readonly Reaction[];
  previous: readonly Reaction[];
}

export interface ReactionSnapshot {
  chatMatches: boolean;
  reactions: readonly Reaction[] | null;
}

export type ReactionFailure = 'ignore' | 'keep' | { revert: Reaction[] };

/**
 * Decide qué hacer si `waReact` falla:
 * - `ignore`: cambió el chat, desapareció el mensaje o hay una intención más nueva.
 * - `revert`: seguimos mostrando exactamente lo aplicado; se revierte a `previous`.
 * - `keep`: un evento «reaction» ya cambió el estado; no se pisa, solo se avisa.
 */
export function resolveReactionFailure(
  attempt: ReactionAttempt,
  latestToken: number | undefined,
  current: ReactionSnapshot,
): ReactionFailure {
  if (!current.chatMatches || current.reactions === null) return 'ignore';
  if (latestToken !== attempt.token) return 'ignore';
  if (!sameReactions(current.reactions, attempt.applied)) return 'keep';
  return { revert: cloneReactions(attempt.previous) };
}

export class ReactionTracker {
  private tokens = new Map<string, number>();

  begin(messageId: string): number {
    const token = (this.tokens.get(messageId) ?? 0) + 1;
    this.tokens.set(messageId, token);
    return token;
  }

  latest(messageId: string): number | undefined {
    return this.tokens.get(messageId);
  }
}

export interface ReactionHost {
  native: boolean;
  isOnline: () => boolean;
  isReadOnly: () => boolean;
  chatJid: () => string | null;
  isCurrent: (jid: string) => boolean;
  getMessages: () => Message[];
  setMessages: (messages: Message[]) => void;
  setError: (message: string) => void;
  clearError: () => void;
}

export type ReactionSender = (params: ReactionParams) => Promise<unknown>;

/** Aplica la reacción optimista y revierte con aviso si el envío falla. */
export function reactToMessage(
  host: ReactionHost,
  tracker: ReactionTracker,
  message: Message,
  emoji: string,
  send: ReactionSender = waReact,
): void {
  if (host.isReadOnly()) return;
  if (host.native && !host.isOnline()) {
    host.setError(REACTION_OFFLINE_ERROR);
    return;
  }
  const jid = host.chatJid();
  if (!jid) return;
  const current = host.getMessages().find((item) => item.id === message.id);
  if (!current || !isMessageActionable(current)) return;
  host.clearError();
  const previous = cloneReactions(current.reactions);
  const wireEmoji = reactionWireEmoji(previous, emoji);
  const applied = toggleMyReaction(previous, emoji);
  const token = tracker.begin(current.id);
  host.setMessages(host.getMessages().map((item) =>
    item.id === current.id ? { ...item, reactions: applied } : item,
  ));
  if (!host.native) return;
  void send({ chat_jid: jid, message_id: current.id, emoji: wireEmoji }).catch(() => {
    const latest = host.getMessages().find((item) => item.id === current.id);
    const outcome = resolveReactionFailure(
      {
        chatJid: jid,
        messageId: current.id,
        token,
        applied,
        previous,
      },
      tracker.latest(current.id),
      { chatMatches: host.isCurrent(jid), reactions: latest?.reactions ?? null },
    );
    if (outcome === 'ignore') return;
    if (outcome !== 'keep') {
      host.setMessages(host.getMessages().map((item) =>
        item.id === current.id ? { ...item, reactions: outcome.revert } : item,
      ));
    }
    host.setError(REACTION_FAILED_ERROR);
  });
}

export function createReactions(
  host: ReactionHost,
  send: ReactionSender = waReact,
): { react: (message: Message, emoji: string) => void } {
  const tracker = new ReactionTracker();
  return {
    react: (message, emoji) => reactToMessage(host, tracker, message, emoji, send),
  };
}
