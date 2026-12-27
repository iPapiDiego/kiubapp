import type { ChatPresenceState, Message, PinnedMessage } from '../types/wa';
import { setPanelSwapHandler, type ChatSelection, type PanelSide } from './conversation-bus';
import type { createLiveJournal } from './conversation-logic';
import type { MediaActionHost } from './conversation-media-actions';
import type { OlderPhase } from './conversation-older';
import type { ReactionHost } from './conversation-reactions';
import type { TextSenderHost } from './conversation-text';

/** Estado vivo de un panel que se intercambia tal cual al cambiar los chats de lado. */
export interface ControllerSwapState {
  chat: ChatSelection | null;
  messages: Message[];
  nextBefore: string | null;
  loadingOlder: boolean;
  loadingFirst: boolean;
  loadError: boolean;
  replyTo: Message | null;
  pinned: PinnedMessage | null;
  presence: ChatPresenceState;
  actionError: string;
  revision: number;
  aroundRevision: number;
  painted: boolean;
  demoTimers: ReturnType<typeof setTimeout>[];
  pendingRead: boolean;
  readOnPaint: boolean;
  historical: boolean;
  olderPhase: OlderPhase;
  typingSent: boolean;
  /** Diario de cambios en vivo: viaja con el chat para no perder los de una carga en curso. */
  journal: ReturnType<typeof createLiveJournal<Message[]>>;
}

export interface SwapParticipant {
  snapshot(): ControllerSwapState;
  adopt(state: ControllerSwapState): void;
}

const swapParticipants = new Map<PanelSide, SwapParticipant>();
/** Cómo encontrar al controlador que ahora tiene un chat (tras intercambiar paneles). */
const sideTextHosts = new Map<PanelSide, { jid: () => string | null; host: TextSenderHost }>();
const sideMediaHosts = new Map<PanelSide, { jid: () => string | null; host: MediaActionHost }>();
const sideReactionHosts = new Map<PanelSide, { jid: () => string | null; host: ReactionHost }>();

export function textHostForChat(jid: string): TextSenderHost | null {
  for (const entry of sideTextHosts.values()) if (entry.jid() === jid) return entry.host;
  return null;
}

export function mediaHostForChat(jid: string): MediaActionHost | null {
  for (const entry of sideMediaHosts.values()) if (entry.jid() === jid) return entry.host;
  return null;
}

export function reactionHostForChat(jid: string): ReactionHost | null {
  for (const entry of sideReactionHosts.values()) if (entry.jid() === jid) return entry.host;
  return null;
}

export function registerSwapParticipant(side: PanelSide, participant: SwapParticipant): () => void {
  swapParticipants.set(side, participant);
  return () => {
    if (swapParticipants.get(side) === participant) swapParticipants.delete(side);
  };
}

export function registerSideTextHost(
  side: PanelSide,
  entry: { jid: () => string | null; host: TextSenderHost },
): () => void {
  sideTextHosts.set(side, entry);
  return () => {
    if (sideTextHosts.get(side) === entry) sideTextHosts.delete(side);
  };
}

export function registerSideMediaHost(
  side: PanelSide,
  entry: { jid: () => string | null; host: MediaActionHost },
): () => void {
  sideMediaHosts.set(side, entry);
  return () => {
    if (sideMediaHosts.get(side) === entry) sideMediaHosts.delete(side);
  };
}

export function registerSideReactionHost(
  side: PanelSide,
  entry: { jid: () => string | null; host: ReactionHost },
): () => void {
  sideReactionHosts.set(side, entry);
  return () => {
    if (sideReactionHosts.get(side) === entry) sideReactionHosts.delete(side);
  };
}

/** Intercambia el estado vivo de los dos controladores en un solo paso, sin recargar nada. */
export function swapLiveControllerStates(): boolean {
  const left = swapParticipants.get('left');
  const right = swapParticipants.get('right');
  if (!left || !right) return false;
  const leftState = left.snapshot();
  const rightState = right.snapshot();
  left.adopt(rightState);
  right.adopt(leftState);
  return true;
}

setPanelSwapHandler(swapLiveControllerStates);
