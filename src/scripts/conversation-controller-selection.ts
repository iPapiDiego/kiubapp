import type {
  ChatPresenceState, Message, PinnedMessage,
} from '../types/wa';
import {
  chatMergeTarget, movingPanelChatJid, type ChatSelection,
} from './conversation-bus';
import { demoConversation } from './conversation-demo';
import { readDemoHistory } from './demo-history';
import { mediaUi } from './conversation-media-state.svelte';
import { takePrivateReply } from './private-reply';
import type { OlderPhase } from './conversation-older';

interface SelectionHost {
  native: boolean;
  isLocked: () => boolean;
  getChat: () => ChatSelection | null;
  setChat: (chat: ChatSelection | null) => void;
  getReplyTo: () => Message | null;
  setReplyTo: (message: Message | null) => void;
  setMessages: (messages: Message[]) => void;
  setNextBefore: (value: string | null) => void;
  setPinned: (value: PinnedMessage | null) => void;
  setPresence: (value: ChatPresenceState) => void;
  setOlderPhase: (value: OlderPhase) => void;
  setLoadingFirst: (value: boolean) => void;
  getReadOnPaint: () => boolean;
  setReadOnPaint: (value: boolean) => void;
  getTypingSent: () => boolean;
  setTyping: (typing: boolean) => void;
  getRevision: () => number;
  clearConversation: (preserveDroppedFor?: string | null) => void;
  reportActiveChat: () => void;
  merge: (jid: string, list: Message[]) => Message[];
  subscribePresence: () => void;
  drafts: {
    get(jid: string): string;
    set(jid: string, text: string): void;
    flush(jid: string): void;
    open(jid: string): void;
  };
  failedUi: { open(jid: string): void };
  pages: {
    loadFirstPage(current: number, selection: ChatSelection): Promise<void> | void;
    markReadIfVisible(): boolean;
  };
  gate: { hold(callback: () => void): void };
  cache: { get(jid: string): { messages: Message[]; nextBefore: string | null } | null | undefined };
}

/** Cita en curso de un chat que se traslada de panel al cerrar el izquierdo. */
const carriedReplies = new Map<string, Message>();

/** Cambia la conversación abierta en el panel: caché, demo, cita y primera página. */
export function openConversationSelection(host: SelectionHost, selection: ChatSelection | null): void {
  const chat = host.getChat();
  if (!selection) {
    if (!chat) return;
    if (movingPanelChatJid() === chat.jid && host.getReplyTo()) {
      carriedReplies.set(chat.jid, host.getReplyTo() as Message);
    }
    host.drafts.flush(chat.jid);
    if (host.getTypingSent()) host.setTyping(false);
    host.setChat(null);
    host.clearConversation();
    host.reportActiveChat();
    return;
  }
  if (host.isLocked()) return;
  if (chat && chat.jid === selection.jid) {
    if (chat.name !== selection.name || chat.kind !== selection.kind || !!chat.archived !== !!selection.archived) {
      host.setChat({ ...selection });
    }
    return;
  }
  const merging = chat !== null && chatMergeTarget(chat.jid) === selection.jid;
  const mergedReply = merging ? host.getReplyTo() : null;
  if (chat) {
    if (merging) {
      const movable = host.drafts as typeof host.drafts & { move?: (from: string, to: string) => void };
      if (typeof movable.move === 'function') {
        movable.move(chat.jid, selection.jid);
      } else {
        const moved = host.drafts.get(chat.jid);
        if (moved && !host.drafts.get(selection.jid)) host.drafts.set(selection.jid, moved);
      }
      if (mediaUi.dropped.length > 0 && mediaUi.droppedChatJid === chat.jid) {
        mediaUi.droppedChatJid = selection.jid;
      }
    }
    host.drafts.flush(chat.jid);
  }
  // Antes de cambiar: el «escribiendo» se cierra en el chat donde se abrió.
  if (host.getTypingSent()) host.setTyping(false);
  host.setChat({ ...selection });
  host.drafts.open(selection.jid); host.clearConversation(selection.jid);
  host.failedUi.open(selection.jid);
  // Al verse solo se marca si su primera página ya llegó bien mientras tanto.
  host.gate.hold(() => {
    if (host.getReadOnPaint()) {
      host.setReadOnPaint(false);
      host.pages.markReadIfVisible();
    }
  });
  const carried = carriedReplies.get(selection.jid);
  if (carried) carriedReplies.delete(selection.jid);
  host.setReplyTo(carried ?? mergedReply ?? takePrivateReply(selection.jid));
  host.reportActiveChat();
  if (!host.native) {
    const demo = demoConversation(selection);
    host.setMessages(host.merge(selection.jid, demo.messages));
    host.setNextBefore(demo.nextBefore);
    host.setPinned(demo.pinned);
    host.setPresence(demo.presence);
    host.setOlderPhase(readDemoHistory().older ?? 'idle');
    return;
  }
  host.subscribePresence();
  const cached = host.cache.get(selection.jid);
  if (cached) {
    host.setMessages(host.merge(selection.jid, cached.messages));
    host.setNextBefore(cached.nextBefore);
    host.setLoadingFirst(false);
  } else {
    host.setLoadingFirst(true);
  }
  const current = host.getRevision();
  void host.pages.loadFirstPage(current, selection);
}
