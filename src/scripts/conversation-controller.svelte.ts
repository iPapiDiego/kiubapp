import { waSetActiveChat } from '../lib/tauri/notifications';
import {
  waMarkRead, waMessagesList, waReact, waSendText, waSetTyping, waSubscribePresence,
} from '../lib/tauri/wa';
import type { Message, PresenceEvent } from '../types/wa';
import {
  currentConversation, onConversationChange, selectConversation, type ChatSelection,
} from './conversation-bus';
import { demoConversation } from './conversation-demo';
import { startConversationEvents } from './conversation-events';
import type { SendKind } from './conversation-media';
import {
  sendDroppedAction, sendMediaAction, toggleStarAction, type MediaActionHost,
} from './conversation-media-actions';
import { clearMediaUi, mediaUi, startMediaEvents } from './conversation-media-state.svelte';
import { startPresence } from './presence';
import {
  applyReactionEvent, applyStatusEvent, createPendingMessage, DraftStore, isReadOnlyKind,
  messageIdForClient, reconcileSent, removeMessage, sortMessages, toggleMyReaction, upsertMessage,
} from './conversation-logic';

type Presence = { typing: boolean; online: boolean | null };

function mergeMessages(first: readonly Message[], second: readonly Message[]): Message[] {
  const merged = new Map<string, Message>();
  for (const message of first) merged.set(message.id, message);
  for (const message of second) merged.set(message.id, message);
  return sortMessages([...merged.values()]);
}

/** Estado y efectos de la conversación activa, separado de la vista Svelte. */
export function createConversationController(native: boolean) {
  let chat = $state<ChatSelection | null>(null);
  let messages = $state<Message[]>([]);
  let nextBefore = $state<string | null>(null);
  let loadingOlder = $state(false);
  let replyTo = $state<Message | null>(null);
  let pinned = $state<string | null>(null);
  let presence = $state<Presence>({ typing: false, online: null });
  let locked = $state(native);
  let revision = 0;
  let demoTimers: ReturnType<typeof setTimeout>[] = [];
  let pendingRead = false;
  const drafts = new DraftStore();

  function clearConversation(): void {
    revision += 1;
    demoTimers.forEach((timer) => clearTimeout(timer));
    demoTimers = [];
    messages = []; nextBefore = null; replyTo = null;
    pinned = null; loadingOlder = false; clearMediaUi();
    presence = { typing: false, online: null };
    pendingRead = false;
  }

  function isReadOnly(): boolean {
    return chat !== null && isReadOnlyKind(chat.kind);
  }

  function canMarkRead(): boolean {
    if (!native || !chat || locked) return false;
    const area = document.querySelector<HTMLElement>('#shell-content-area');
    const view = document.querySelector<HTMLElement>('#chats-view');
    if (area?.hidden || view?.hidden) return false;
    return document.visibilityState === 'visible' && document.hasFocus();
  }

  function markReadIfVisible(): boolean {
    if (!canMarkRead() || !chat) return false;
    const jid = chat.jid;
    void waMarkRead(jid)
      .then(() => {
        if (chat?.jid === jid) pendingRead = false;
      })
      .catch(() => {});
    return true;
  }

  function atConversationBottom(): boolean {
    const log = document.querySelector<HTMLElement>('#conversation-slot [role="log"]');
    if (!log) return true;
    return log.scrollHeight - log.scrollTop - log.clientHeight < 64;
  }

  async function loadFirstPage(current: number, active: ChatSelection): Promise<void> {
    try {
      const result = await waMessagesList({ chat_jid: active.jid, limit: 50, before: null });
      if (current !== revision || chat?.jid !== active.jid) return;
      messages = result.messages;
      nextBefore = result.next_before;
      markReadIfVisible();
    } catch {
      // La conversación queda vacía; el usuario puede reintentar abriendo otro chat.
    }
  }

  function reportActiveChat(): void {
    if (!native) return;
    const content = document.querySelector<HTMLElement>('#shell-content-area');
    const view = document.querySelector<HTMLElement>('#chats-view');
    const open = !locked && chat && !content?.hidden && !view?.hidden ? chat.jid : null;
    void waSetActiveChat(open).catch(() => {});
  }

  function openSelection(selection: ChatSelection | null): void {
    if (!selection) { chat = null; clearConversation(); reportActiveChat(); return; }
    if (locked) return;
    if (chat && chat.jid === selection.jid) {
      if (chat.name !== selection.name || chat.kind !== selection.kind) chat = { ...selection };
      return;
    }
    chat = { ...selection };
    clearConversation();
    reportActiveChat();
    const current = ++revision;
    if (!native) {
      const demo = demoConversation(selection);
      messages = demo.messages;
      nextBefore = demo.nextBefore;
      pinned = demo.pinned;
      presence = demo.presence;
      return;
    }
    if (selection.kind === 'direct') {
      void waSubscribePresence(selection.jid).catch(() => {});
    }
    void loadFirstPage(current, selection);
  }

  async function loadOlder(): Promise<void> {
    if (!native || loadingOlder || !chat || !nextBefore) return;
    const active = chat;
    const before = nextBefore;
    const current = revision;
    loadingOlder = true;
    try {
      const result = await waMessagesList({ chat_jid: active.jid, limit: 50, before });
      if (current !== revision || chat?.jid !== active.jid) return;
      messages = mergeMessages(result.messages, messages);
      nextBefore = result.next_before;
    } catch {
      // Se conserva el cursor para reintentar al volver a subir.
    } finally {
      if (current === revision) loadingOlder = false;
    }
  }

  function finishDemo(id: string, chatJid: string): void {
    const schedule = (delay: number, status: 'sent' | 'delivered' | 'read') => {
      demoTimers.push(setTimeout(() => {
        if (chat?.jid !== chatJid) return;
        messages = applyStatusEvent(messages, { ids: [id], status });
      }, delay));
    };
    schedule(450, 'sent'); schedule(1000, 'delivered'); schedule(1600, 'read');
  }

  async function send(rawText: string): Promise<void> {
    const active = chat;
    if (!active || isReadOnlyKind(active.kind) || !rawText.trim()) return;
    const clientId = crypto.randomUUID();
    const pending = createPendingMessage({
      chatJid: active.jid,
      text: rawText,
      replyTo,
      clientId,
      timestamp: Math.floor(Date.now() / 1000),
    });
    const replyId = replyTo?.id ?? null;
    messages = upsertMessage(messages, pending);
    drafts.clear(active.jid);
    replyTo = null;
    if (native) void waSetTyping(active.jid, false).catch(() => {});
    if (!native) {
      finishDemo(pending.id, active.jid);
      return;
    }
    try {
      const result = await waSendText({
        chat_jid: active.jid,
        text: rawText,
        reply_to: replyId,
        client_id: clientId,
      });
      if (chat?.jid !== active.jid) return;
      messages = reconcileSent(messages, clientId, result.message);
    } catch {
      if (chat?.jid === active.jid) {
        messages = applyStatusEvent(messages, {
          ids: [messageIdForClient(clientId)],
          status: 'failed',
        });
      }
    }
  }

  const mediaHost: MediaActionHost = {
    native,
    get chatJid() { return chat?.jid ?? ''; },
    isCurrent: (jid) => chat?.jid === jid,
    getMessages: () => messages,
    setMessages: (list) => { messages = list; },
    getReply: () => replyTo,
    clearReply: () => { replyTo = null; },
    getCaption: (jid) => drafts.get(jid),
    clearDraft: (jid) => drafts.clear(jid),
    dropped: () => mediaUi.dropped,
    setDropped: (count) => { mediaUi.dropped = count; },
    scheduleDemo: (id, jid) => finishDemo(id, jid),
  };

  function sendMedia(kind: SendKind): Promise<boolean> {
    if (!chat || isReadOnlyKind(chat.kind)) return Promise.resolve(false);
    void waSetTyping(chat.jid, false).catch(() => {});
    return sendMediaAction(mediaHost, kind);
  }

  function sendDropped(kind: SendKind): Promise<boolean> {
    if (!chat || isReadOnlyKind(chat.kind)) return Promise.resolve(false);
    return sendDroppedAction(mediaHost, kind);
  }

  function setMessages(list: Message[]): void { messages = list; }
  function scheduleDemoVoice(id: string, jid: string): void { finishDemo(id, jid); }

  function toggleStar(message: Message): void {
    if (chat && !isReadOnlyKind(chat.kind)) toggleStarAction(mediaHost, message);
  }
  function react(message: Message, emoji: string): void {
    const active = chat;
    if (!active || isReadOnlyKind(active.kind)) return;
    const mine = message.reactions.find((reaction) => reaction.from_me);
    const removing = emoji === '' || (mine !== undefined && mine.emoji === emoji);
    messages = messages.map((item) =>
      item.id === message.id
        ? { ...item, reactions: toggleMyReaction(item.reactions, emoji) }
        : item,
    );
    if (native) {
      void waReact({
        chat_jid: active.jid,
        message_id: message.id,
        emoji: removing ? '' : emoji,
      }).catch(() => {});
    }
  }

  function setReply(message: Message | null): void {
    if (isReadOnly()) return;
    replyTo = message;
  }

  function setTyping(typing: boolean): void {
    if (native && chat && !isReadOnlyKind(chat.kind)) {
      void waSetTyping(chat.jid, typing).catch(() => {});
    }
  }

  function getDraft(jid: string): string { return drafts.get(jid); }

  function setDraft(jid: string, value: string): void { drafts.set(jid, value); }

  function start(): () => void {
    locked = native ? document.documentElement.dataset.locked !== 'false' : false;
    const off = onConversationChange((selection) => openSelection(selection));
    const stopMedia = startMediaEvents(native);
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (nextLocked === locked) return;
      locked = nextLocked;
      if (locked) {
        const active = chat;
        if (native && active && !isReadOnlyKind(active.kind)) {
          void waSetTyping(active.jid, false).catch(() => {});
        }
        chat = null;
        clearConversation();
        drafts.clearAll();
        selectConversation(null);
      }
      reportActiveChat();
    };
    const onFocus = (): void => {
      if (pendingRead) markReadIfVisible();
    };
    const onScroll = (event: Event): void => {
      if (!pendingRead) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches('#conversation-slot [role="log"]')) {
        return;
      }
      if (atConversationBottom()) markReadIfVisible();
    };
    const stopPresence = startPresence();
    const onViewChange = (): void => {
      reportActiveChat();
    };
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('shell-view-changed', onViewChange);
    window.addEventListener('wa-state-change', onViewChange);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    document.addEventListener('scroll', onScroll, true);
    const stopEvents = startConversationEvents(native, {
      activeChat: () => (locked ? null : chat),
      upsertIncoming: (message) => {
        messages = upsertMessage(messages, message);
        if (!message.from_me) {
          presence = { ...presence, typing: false };
          pendingRead = true;
          if (atConversationBottom()) markReadIfVisible();
        }
      },
      applyStatus: (event) => { messages = applyStatusEvent(messages, event); },
      removeMessage: (id) => { messages = removeMessage(messages, id); },
      applyReaction: (id, reactions) => {
        messages = applyReactionEvent(messages, id, reactions);
      },
      applyPresence: (event: PresenceEvent) => {
        const online = chat?.kind === 'direct'
          ? (event.online ?? presence.online)
          : null;
        presence = { typing: event.typing === true, online };
      },
    });
    const initial = currentConversation();
    if (initial) openSelection(initial);
    return () => {
      off();
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('shell-view-changed', onViewChange);
      window.removeEventListener('wa-state-change', onViewChange);
      if (native) void waSetActiveChat(null).catch(() => {});
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      document.removeEventListener('scroll', onScroll, true);
      stopPresence();
      stopEvents();
      stopMedia();
      demoTimers.forEach((timer) => clearTimeout(timer));
      if (native && chat && !isReadOnlyKind(chat.kind)) {
        void waSetTyping(chat.jid, false).catch(() => {});
      }
    };
  }

  return {
    get chat() { return chat; },
    get messages() { return messages; },
    get nextBefore() { return nextBefore; },
    get loadingOlder() { return loadingOlder; },
    get replyTo() { return replyTo; },
    get pinned() { return pinned; },
    get presence() { return presence; },
    openSelection,
    loadOlder,
    send,
    sendMedia,
    sendDropped,
    setMessages,
    scheduleDemoVoice,
    toggleStar,
    react,
    setReply,
    setTyping,
    getDraft,
    setDraft,
    start,
  };
}
