import { waSetActiveChat } from '../lib/tauri/notifications';
import {
  waClearDropped, waMarkRead, waMessagesList, waReact, waSendText, waSetTyping, waSubscribePresence,
} from '../lib/tauri/wa';
import type { Message, MessagesListResult, PinnedMessage, PresenceEvent } from '../types/wa';
import { onAccountChange } from './account-reset';
import { ConversationCache } from './conversation-cache';
import { clearStickerCache } from './conversation-media';
import {
  currentConversation, onConversationChange, selectConversation, type ChatSelection,
} from './conversation-bus';
import { demoConversation } from './conversation-demo';
import { startConversationEvents } from './conversation-events';
import type { SendKind } from './conversation-media';
import {
  sendDroppedAction, sendMediaAction, toggleStarAction, type MediaActionHost,
} from './conversation-media-actions';
import { clearDropped, clearMediaUi, mediaUi, startMediaEvents } from './conversation-media-state.svelte';
import { startPresence } from './presence';
import {
  applyReactionEvent, applyStatusEvent, createPendingMessage, DraftStore, isReadOnlyKind,
  messageIdForClient, reconcileSent, removeMessage, sortMessages, toggleMyReaction, upsertMessage,
} from './conversation-logic';
import { retryUntil } from './retry';

type Presence = { typing: boolean; online: boolean | null };

const OFFLINE_SEND_ERROR = 'Sin conexión. Conéctate a WhatsApp para enviar.';
const SEND_FAILED_ERROR = 'No se pudo enviar el mensaje. Inténtalo de nuevo.';
const FIRST_PAGE_ATTEMPTS = 4;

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
  let loadingFirst = $state(false);
  let loadError = $state(false);
  let replyTo = $state<Message | null>(null);
  let pinned = $state<PinnedMessage | null>(null);
  let presence = $state<Presence>({ typing: false, online: null });
  let waState = $state<string | null>(native ? null : 'connected');
  let locked = $state(native);
  let actionError = $state('');
  let revision = 0;
  let demoTimers: ReturnType<typeof setTimeout>[] = [];
  let pendingRead = false;
  const drafts = new DraftStore();
  const cache = new ConversationCache();

  const online = $derived(waState === 'connected');
  function rememberActive(): void {
    if (!native || locked || !chat) return;
    cache.set(chat.jid, { messages, nextBefore });
  }
  function clearConversation(): void {
    revision += 1;
    demoTimers.forEach((timer) => clearTimeout(timer));
    demoTimers = [];
    messages = []; nextBefore = null; replyTo = null;
    pinned = null; loadingOlder = false; loadingFirst = false; loadError = false;
    actionError = '';
    clearMediaUi();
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
    let result: MessagesListResult;
    try {
      result = await retryUntil(
        () => waMessagesList({ chat_jid: active.jid, limit: 50, before: null }),
        {
          isCancelled: () => current !== revision || locked,
          maxAttempts: FIRST_PAGE_ATTEMPTS,
        },
      );
    } catch {
      if (current !== revision || chat?.jid !== active.jid) return;
      if (loadingFirst) {
        loadingFirst = false;
        loadError = true;
      }
      return;
    }
    if (current !== revision || chat?.jid !== active.jid) return;
    messages = result.messages;
    nextBefore = result.next_before;
    pinned = result.pinned ?? null;
    loadingFirst = false;
    loadError = false;
    rememberActive();
    markReadIfVisible();
  }
  function retryFirstPage(): void {
    if (!native || !chat || loadingFirst) return;
    const active = chat;
    loadError = false;
    loadingFirst = true;
    const current = revision;
    void loadFirstPage(current, active);
  }
  function reportActiveChat(): void {
    if (!native) return;
    const content = document.querySelector<HTMLElement>('#shell-content-area');
    const view = document.querySelector<HTMLElement>('#chats-view');
    const open = !locked && chat && !content?.hidden && !view?.hidden ? chat.jid : null;
    void waSetActiveChat(open).catch(() => {});
    void waClearDropped(Boolean(open && chat && !isReadOnlyKind(chat.kind))).catch(() => {});
  }
  function openSelection(selection: ChatSelection | null): void {
    if (!selection) { chat = null; clearConversation(); reportActiveChat(); return; }
    if (locked) return;
    if (chat && chat.jid === selection.jid) {
      if (chat.name !== selection.name || chat.kind !== selection.kind || !!chat.archived !== !!selection.archived) chat = { ...selection };
      return;
    }
    chat = { ...selection };
    clearConversation();
    reportActiveChat();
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
    const cached = cache.get(selection.jid);
    if (cached) {
      messages = cached.messages;
      nextBefore = cached.nextBefore;
      loadingFirst = false;
    } else {
      loadingFirst = true;
    }
    const current = revision;
    void loadFirstPage(current, selection);
  }

  async function loadOlder(): Promise<void> {
    if (!native || loadingOlder || !chat || !nextBefore) return;
    const active = chat;
    const before = nextBefore;
    const current = revision;
    loadingOlder = true;
    try {
      const result = await retryUntil(
        () => waMessagesList({ chat_jid: active.jid, limit: 50, before }),
        { isCancelled: () => current !== revision || chat?.jid !== active.jid || locked },
      );
      if (current !== revision || chat?.jid !== active.jid) return;
      messages = mergeMessages(result.messages, messages);
      nextBefore = result.next_before;
      rememberActive();
    } catch {
      // Cancelado por bloqueo, cambio de cuenta o de chat.
    } finally {
      if (current === revision) loadingOlder = false;
    }
  }
  function finishDemo(id: string, chatJid: string): void {
    const schedule = (delay: number, status: 'sent' | 'delivered' | 'read') => {
      demoTimers.push(setTimeout(() => {
        if (chat?.jid !== chatJid) return;
        setMessages(applyStatusEvent(messages, { ids: [id], status }));
      }, delay));
    };
    schedule(450, 'sent'); schedule(1000, 'delivered'); schedule(1600, 'read');
  }

  function setMessages(list: Message[]): void {
    messages = list;
    rememberActive();
  }

  async function send(rawText: string): Promise<void> {
    const active = chat;
    if (!active || isReadOnlyKind(active.kind) || !rawText.trim()) return;
    actionError = '';
    const clientId = crypto.randomUUID();
    const pending = createPendingMessage({
      chatJid: active.jid,
      text: rawText,
      replyTo,
      clientId,
      timestamp: Math.floor(Date.now() / 1000),
    });
    const replyId = replyTo?.id ?? null;
    setMessages(upsertMessage(messages, pending));
    drafts.clear(active.jid);
    replyTo = null;
    if (native) void waSetTyping(active.jid, false).catch(() => {});
    if (!native) {
      finishDemo(pending.id, active.jid);
      return;
    }
    if (!online) {
      setMessages(applyStatusEvent(messages, {
        ids: [messageIdForClient(clientId)],
        status: 'failed',
      }));
      actionError = OFFLINE_SEND_ERROR;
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
      setMessages(reconcileSent(messages, clientId, result.message));
    } catch {
      if (chat?.jid === active.jid) {
        setMessages(applyStatusEvent(messages, {
          ids: [messageIdForClient(clientId)],
          status: 'failed',
        }));
        actionError = SEND_FAILED_ERROR;
      }
    }
  }

  const mediaHost: MediaActionHost = {
    native,
    get chatJid() { return chat?.jid ?? ''; },
    isCurrent: (jid) => chat?.jid === jid,
    getMessages: () => messages,
    setMessages: (list) => { setMessages(list); },
    getReply: () => replyTo,
    clearReply: () => { replyTo = null; },
    getCaption: (jid) => drafts.get(jid),
    clearDraft: (jid) => drafts.clear(jid),
    dropped: () => mediaUi.dropped,
    setDropped: (files) => { mediaUi.dropped = files; },
    scheduleDemo: (id, jid) => finishDemo(id, jid),
  };

  function sendMedia(kind: SendKind): Promise<boolean> {
    if (!chat || isReadOnlyKind(chat.kind)) return Promise.resolve(false);
    if (native && !online) {
      actionError = OFFLINE_SEND_ERROR;
      return Promise.resolve(false);
    }
    actionError = '';
    void waSetTyping(chat.jid, false).catch(() => {});
    return sendMediaAction(mediaHost, kind);
  }

  function sendDropped(kind: SendKind): Promise<boolean> {
    if (!chat || isReadOnlyKind(chat.kind)) return Promise.resolve(false);
    if (native && !online) {
      actionError = OFFLINE_SEND_ERROR;
      return Promise.resolve(false);
    }
    actionError = '';
    return sendDroppedAction(mediaHost, kind);
  }

  function scheduleDemoVoice(id: string, jid: string): void { finishDemo(id, jid); }

  function toggleStar(message: Message): void {
    if (!chat || isReadOnlyKind(chat.kind)) return;
    if (native && !online) {
      actionError = OFFLINE_SEND_ERROR;
      return;
    }
    actionError = '';
    toggleStarAction(mediaHost, message);
  }

  function react(message: Message, emoji: string): void {
    const active = chat;
    if (!active || isReadOnlyKind(active.kind)) return;
    if (native && !online) {
      actionError = OFFLINE_SEND_ERROR;
      return;
    }
    actionError = '';
    const mine = message.reactions.find((reaction) => reaction.from_me);
    const removing = emoji === '' || (mine !== undefined && mine.emoji === emoji);
    setMessages(messages.map((item) =>
      item.id === message.id
        ? { ...item, reactions: toggleMyReaction(item.reactions, emoji) }
        : item,
    ));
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
    if (native && online && chat && !isReadOnlyKind(chat.kind)) {
      void waSetTyping(chat.jid, typing).catch(() => {});
    }
  }

  function clearActionError(): void { actionError = ''; }
  function getDraft(jid: string): string { return drafts.get(jid); }
  function setDraft(jid: string, value: string): void { drafts.set(jid, value); }

  function start(): () => void {
    if (native) {
      waState = document.documentElement.dataset.waState ?? null;
      locked = document.documentElement.dataset.locked !== 'false';
    } else {
      waState = 'connected';
      locked = false;
    }
    const off = onConversationChange((selection) => openSelection(selection));
    const stopMedia = startMediaEvents(native, () => {
      const area = document.querySelector<HTMLElement>('#shell-content-area');
      const view = document.querySelector<HTMLElement>('#chats-view');
      return !!chat && !locked && !isReadOnlyKind(chat.kind) && !area?.hidden && !view?.hidden;
    });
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
        cache.clear();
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
      clearDropped();
      reportActiveChat();
    };
    const onState = (event: Event): void => {
      const state = (event as CustomEvent<{ state?: string }>).detail?.state;
      if (typeof state === 'string') waState = state;
      if (waState === 'connected') actionError = '';
      reportActiveChat();
    };
    const stopAccount = onAccountChange((change) => {
      if (change.type !== 'reset') return;
      cache.clear();
      clearStickerCache();
      drafts.clearAll();
      const active = chat;
      if (native && active && !isReadOnlyKind(active.kind) && online) {
        void waSetTyping(active.jid, false).catch(() => {});
      }
      chat = null;
      clearConversation();
      reportActiveChat();
      selectConversation(null);
    });
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('shell-view-changed', onViewChange);
    window.addEventListener('wa-state-change', onState);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    document.addEventListener('scroll', onScroll, true);
    const stopEvents = startConversationEvents(native, {
      activeChat: () => (locked ? null : chat),
      upsertIncoming: (message) => {
        setMessages(upsertMessage(messages, message));
        if (!message.from_me) {
          presence = { ...presence, typing: false };
          pendingRead = true;
          if (atConversationBottom()) markReadIfVisible();
        }
      },
      applyStatus: (event) => { setMessages(applyStatusEvent(messages, event)); },
      removeMessage: (id) => {
        if (pinned?.id === id) pinned = null;
        setMessages(removeMessage(messages, id));
      },
      applyReaction: (id, reactions) => {
        setMessages(applyReactionEvent(messages, id, reactions));
      },
      applyPinned: (next) => { pinned = next; },
      applyPresence: (event: PresenceEvent) => {
        const status = chat?.kind === 'direct'
          ? (event.online ?? presence.online)
          : null;
        presence = { typing: event.typing === true, online: status };
      },
    });
    const initial = currentConversation();
    if (initial) openSelection(initial);
    return () => {
      off();
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('shell-view-changed', onViewChange);
      window.removeEventListener('wa-state-change', onState);
      stopAccount();
      if (native) void waSetActiveChat(null).catch(() => {});
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      document.removeEventListener('scroll', onScroll, true);
      stopPresence();
      stopEvents();
      stopMedia();
      demoTimers.forEach((timer) => clearTimeout(timer));
      cache.clear();
      if (native && chat && !isReadOnlyKind(chat.kind) && online) {
        void waSetTyping(chat.jid, false).catch(() => {});
      }
    };
  }

  return {
    get chat() { return chat; },
    get messages() { return messages; },
    get nextBefore() { return nextBefore; },
    get loadingOlder() { return loadingOlder; },
    get loadingFirst() { return loadingFirst; },
    get loadError() { return loadError; },
    get actionError() { return actionError; },
    get replyTo() { return replyTo; },
    get pinned() { return pinned; },
    get presence() { return presence; },
    openSelection,
    loadOlder,
    retryFirstPage,
    send,
    sendMedia,
    sendDropped,
    setMessages,
    scheduleDemoVoice,
    toggleStar,
    react,
    setReply,
    setTyping,
    clearActionError,
    getDraft,
    setDraft,
    start,
  };
}
