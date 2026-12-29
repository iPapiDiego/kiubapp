import { waReact } from '../lib/tauri/wa';
import type { Message, Reaction, ReactionParams } from '../types/wa';
import { toggleMyReaction } from './conversation-logic';

/** Reacciones rápidas compartidas por la barra de reacciones y el menú del mensaje. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export const REACTION_OFFLINE_ERROR = 'Sin conexión. Conéctate a WhatsApp para enviar.';
export const REACTION_FAILED_ERROR = 'No se pudo enviar la reacción. Inténtalo de nuevo.';

/** Eliminados, avisos del sistema, esperas y envíos sin terminar no admiten acciones. */
export function isMessageActionable(message: Message): boolean {
  if (message.kind === 'deleted' || message.kind === 'waiting' || message.kind === 'system') {
    return false;
  }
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
  private confirmed = new Map<string, Reaction[]>();
  private confirmedTokens = new Map<string, number>();
  private pending = new Map<string, Set<number>>();

  /** Abre una intención y refresca el confirmado con `current` si no hay envíos pendientes. */
  begin(messageId: string, current?: readonly Reaction[]): number {
    const token = (this.tokens.get(messageId) ?? 0) + 1;
    this.tokens.set(messageId, token);
    const pending = this.pending.get(messageId) ?? new Set<number>();
    if (pending.size === 0 && current) {
      this.confirmed.set(messageId, cloneReactions(current));
    }
    pending.add(token);
    this.pending.set(messageId, pending);
    return token;
  }

  latest(messageId: string): number | undefined {
    return this.tokens.get(messageId);
  }

  finish(messageId: string, token: number): void {
    this.pending.get(messageId)?.delete(token);
  }

  hasNewerPending(messageId: string, token: number): boolean {
    const pending = this.pending.get(messageId);
    if (!pending) return false;
    for (const item of pending) {
      if (item > token) return true;
    }
    return false;
  }

  /** Confirma el estado dejado por un envío exitoso; ignora respuestas de intentos viejos. */
  confirmSuccess(messageId: string, token: number, reactions: readonly Reaction[]): boolean {
    const confirmedToken = this.confirmedTokens.get(messageId) ?? 0;
    if (token <= confirmedToken) return false;
    this.confirmedTokens.set(messageId, token);
    this.confirmed.set(messageId, cloneReactions(reactions));
    return true;
  }

  /** Confirma el estado autoritativo de un evento «reaction» del sidecar. */
  confirmEvent(messageId: string, reactions: readonly Reaction[]): void {
    this.confirmed.set(messageId, cloneReactions(reactions));
    const latest = this.tokens.get(messageId) ?? 0;
    const confirmedToken = this.confirmedTokens.get(messageId) ?? 0;
    this.confirmedTokens.set(messageId, Math.max(confirmedToken, latest));
  }

  confirmedState(messageId: string): Reaction[] {
    return cloneReactions(this.confirmed.get(messageId) ?? []);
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
  /** Controlador que ahora tiene un chat tras intercambiar paneles. */
  ownerFor?: (jid: string) => ReactionHost | null;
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
  const token = tracker.begin(current.id, previous);
  host.setMessages(host.getMessages().map((item) =>
    item.id === current.id ? { ...item, reactions: applied } : item,
  ));
  if (!host.native) {
    tracker.finish(current.id, token);
    return;
  }
  const ownerFor = (): ReactionHost => host.ownerFor?.(jid) ?? host;
  void send({ chat_jid: jid, message_id: current.id, emoji: wireEmoji }).then(() => {
    tracker.finish(current.id, token);
    const confirmed = tracker.confirmSuccess(current.id, token, applied);
    if (!confirmed || tracker.hasNewerPending(current.id, token)) return;
    const target = ownerFor();
    if (!target.isCurrent(jid)) return;
    const latest = target.getMessages().find((item) => item.id === current.id);
    if (!latest || sameReactions(latest.reactions, applied)) return;
    target.setMessages(target.getMessages().map((item) =>
      item.id === current.id ? { ...item, reactions: cloneReactions(applied) } : item,
    ));
  }).catch(() => {
    tracker.finish(current.id, token);
    const target = ownerFor();
    const latest = target.getMessages().find((item) => item.id === current.id);
    const outcome = resolveReactionFailure(
      {
        chatJid: jid,
        messageId: current.id,
        token,
        applied,
        previous: tracker.confirmedState(current.id),
      },
      tracker.latest(current.id),
      { chatMatches: target.isCurrent(jid), reactions: latest?.reactions ?? null },
    );
    if (outcome === 'ignore') return;
    if (outcome !== 'keep') {
      target.setMessages(target.getMessages().map((item) =>
        item.id === current.id ? { ...item, reactions: outcome.revert } : item,
      ));
    }
    target.setError(REACTION_FAILED_ERROR);
  });
}

export function createReactions(
  host: ReactionHost,
  send: ReactionSender = waReact,
): {
  react: (message: Message, emoji: string) => void;
  applyEvent: (messageId: string, reactions: readonly Reaction[]) => void;
} {
  const tracker = new ReactionTracker();
  return {
    react: (message, emoji) => reactToMessage(host, tracker, message, emoji, send),
    applyEvent: (messageId, reactions) => tracker.confirmEvent(messageId, reactions),
  };
}
