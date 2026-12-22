import { waSetActiveChat } from '../lib/tauri/notifications';
import {
  waClearDropped, waEnqueueDropped, waMarkRead, waMessagesList, waMessagesAround, waSetTyping, waSubscribePresence,
} from '../lib/tauri/wa';
import type { Message, MessagesListResult, PinnedMessage, PresenceEvent } from '../types/wa';
import { onAccountChange } from './account-reset';
import { ConversationCache } from './conversation-cache';
import { ConversationOutbox } from './conversation-outbox';
import { receiveInWindow } from './conversation-history';
import { clearStickerCache } from './conversation-media';
import {
  currentConversation, onConversationChange, selectConversation, type ChatSelection,
} from './conversation-bus';
import { demoConversation } from './conversation-demo';
import { startConversationEvents } from './conversation-events';
import { createMediaCommands, sendTurn, uploads, type MediaActionHost } from './conversation-media-actions';
import { clearDropped, clearMediaUi, mediaUi, startMediaEvents } from './conversation-media-state.svelte';
import { createReactions } from './conversation-reactions';
import { startPresence } from './presence';
import {
  applyReactionEvent, applyStatusEvent, createPendingMessage, DraftStore, isReadOnlyKind,
  removeMessage, sortMessages, upsertMessage,
} from './conversation-logic';
import { retryUntil } from './retry';
import {
  canRetryOlder, mergeOlderMessages, runLoadOlder, type OlderPhase,
} from './conversation-older';
import { readDemoHistory } from './demo-history';
type Presence = { typing: boolean; online: boolean | null };
const FIRST_PAGE_ATTEMPTS = 4;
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
  let revision = 0; let aroundRevision = 0;
  let demoTimers: ReturnType<typeof setTimeout>[] = [];
  let pendingRead = false;
  const drafts = new DraftStore();
  const cache = new ConversationCache();
  const outbox = new ConversationOutbox();
  let historical = $state(false);
  let olderPhase = $state<OlderPhase>('idle');
  const online = $derived(waState === 'connected');
  const merge = (jid: string, list: Message[]): Message[] => uploads.merge(jid, outbox.merge(jid, list));
  function rememberActive(): void {
    if (!native || locked || !chat || historical) return;
    cache.set(chat.jid, { messages, nextBefore });
  }
  function clearConversation(): void {
    revision += 1;
    demoTimers.forEach((timer) => clearTimeout(timer));
    demoTimers = [];
    messages = []; nextBefore = null; replyTo = null; historical = false;
    pinned = null; loadingOlder = false; loadingFirst = false; loadError = false;
    actionError = ''; olderPhase = 'idle';
    clearMediaUi();
    presence = { typing: false, online: null };
    pendingRead = false;
  }
  function isReadOnly(): boolean {
    return chat !== null && isReadOnlyKind(chat.kind);
  }
  function canMarkRead(): boolean {
    if (!native || !chat || locked || historical) return false;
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
    historical = false;
    messages = merge(active.jid, result.messages);
    nextBefore = result.next_before;
    pinned = result.pinned ?? null;
    loadingFirst = false;
    loadError = false;
    if (result.messages.length === 0 && !result.next_before) olderPhase = 'no_anchor';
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
    void waClearDropped(Boolean(open && chat && !isReadOnlyKind(chat.kind)), undefined, open).catch(() => {});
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
      messages = merge(selection.jid, demo.messages);
      nextBefore = demo.nextBefore;
      pinned = demo.pinned;
      presence = demo.presence;
      olderPhase = readDemoHistory().older ?? 'idle';
      return;
    }
    if (selection.kind === 'direct') {
      void waSubscribePresence(selection.jid).catch(() => {});
    }
    const cached = cache.get(selection.jid);
    if (cached) {
      messages = merge(selection.jid, cached.messages);
      nextBefore = cached.nextBefore;
      loadingFirst = false;
    } else {
      loadingFirst = true;
    }
    const current = revision;
    void loadFirstPage(current, selection);
  }
  async function loadOlder(): Promise<void> {
    if (!chat || loadingOlder) return;
    const active = chat;
    const current = revision;
    await runLoadOlder({
      native,
      chatJid: active.jid,
      nextBefore,
      isCancelled: () => current !== revision || chat?.jid !== active.jid || locked,
      getPhase: () => olderPhase,
      setPhase: (phase) => { olderPhase = phase; },
      setLoadingLocal: (loading) => { loadingOlder = loading; },
      isOnline: () => online,
      demoPhase: readDemoHistory().older,
      applyLocal: (result) => {
        messages = mergeOlderMessages(result.messages, messages);
        nextBefore = result.next_before;
        rememberActive();
      },
      applyPhone: (outcome) => {
        if (outcome.phase === 'idle') {
          if (outcome.messages.length === 0) {
            olderPhase = 'done';
            return;
          }
          messages = mergeOlderMessages(outcome.messages, messages);
          nextBefore = outcome.nextBefore;
          rememberActive();
          olderPhase = 'idle';
          return;
        }
        olderPhase = outcome.phase;
      },
    });
  }
  function retryOlder(): void {
    if (!canRetryOlder(olderPhase)) return;
    olderPhase = 'idle';
    void loadOlder();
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
  async function recent(): Promise<void> {
    if (!chat) return;
    const active = chat;
    revision++;
    if (!native) { historical = false; messages = merge(active.jid, demoConversation(active).messages); return; }
    loadingFirst = true;
    await loadFirstPage(revision, active);
  }
  async function around(id: string): Promise<boolean> {
    if (!chat) return false;
    const active = chat; const current = revision; const request = ++aroundRevision;
    try {
      const result = await waMessagesAround({ chat_jid: active.jid, message_id: id, limit: 50 });
      if (current !== revision || request !== aroundRevision || chat?.jid !== active.jid) return false;
      revision++; loadingFirst = false; loadingOlder = false; loadError = false;
      historical = true; messages = result.messages; nextBefore = result.next_before;
      return true;
    } catch { return false; }
  }
  function retryMessage(message: Message): void {
    if (uploads.has(message.id)) return media.retry(message);
    sendQueued(message);
  }
  function sendQueued(message: Message): Promise<void> {
    return outbox.send(message, !native || online, (next, error) => {
      if (chat?.jid !== next.chat_jid || historical) return;
      messages = sortMessages([...messages.filter((item) => item.id !== message.id && item.id !== next.id), next]);
      actionError = error;
    });
  }
  async function send(rawText: string): Promise<void> {
    const active = chat;
    if (!active || isReadOnlyKind(active.kind) || !rawText.trim()) return;
    const pending = createPendingMessage({ chatJid: active.jid, text: rawText, replyTo,
      clientId: crypto.randomUUID(), timestamp: Date.now() / 1000 });
    outbox.put(pending); const snapshot = outbox.snapshot();
    if (historical) { await recent(); if (!outbox.isCurrent(snapshot)) return; if (historical || chat?.jid !== active.jid || loadError) {
      outbox.put({ ...pending, status: 'failed' });
      if (chat?.jid === active.jid) actionError = 'No se pudieron cargar los mensajes recientes. El mensaje se conservó para reintentar.';
      return;
    } }
    actionError = ''; setMessages(upsertMessage(messages, pending));
    drafts.clear(active.jid); replyTo = null;
    if (!native) { outbox.put({ ...pending, status: 'sent' }); finishDemo(pending.id, active.jid); return; }
    void waSetTyping(active.jid, false).catch(() => {});
    void sendTurn(pending.chat_jid, () => (outbox.isCurrent(snapshot) ? sendQueued(pending) : undefined));
  }
  /** Texto de una bandeja sin archivo que admita pie: sale aparte, en el mismo chat. */
  function prepareText(jid: string, text: string): () => Promise<void> | void {
    const pending = createPendingMessage({ chatJid: jid, text, replyTo: null,
      clientId: crypto.randomUUID(), timestamp: Date.now() / 1000 });
    outbox.put(pending);
    if (chat?.jid === jid) setMessages(upsertMessage(messages, pending));
    // Ya se ejecuta dentro del turno del lote: no se vuelve a encolar.
    if (native) return () => sendQueued(pending);
    return () => { outbox.put({ ...pending, status: 'sent' }); finishDemo(pending.id, jid); };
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
    retriesInBubble: true,
    setDraft: (jid, text) => { drafts.set(jid, text); window.dispatchEvent(new Event('wa-draft-restored')); },
    prepareText, enqueue: waEnqueueDropped, inTurn: sendTurn,
    setReply: (message) => { replyTo = message; }, setError: (message) => { actionError = message; },
    forgetChat: (jid) => cache.delete(jid),
  };
  const media = createMediaCommands(mediaHost, {
    chatKind: () => chat?.kind ?? null,
    offline: () => native && !online,
    setError: (message) => { actionError = message; },
  });
  function scheduleDemoVoice(id: string, jid: string): void { finishDemo(id, jid); }
  const reactions = createReactions({
    native,
    isOnline: () => online,
    isReadOnly,
    chatJid: () => chat?.jid ?? null,
    isCurrent: (jid) => chat?.jid === jid,
    getMessages: () => messages,
    setMessages: (list) => { setMessages(list); },
    setError: (message) => { actionError = message; },
    clearError: () => { actionError = ''; },
  });
  function react(message: Message, emoji: string): void {
    reactions.react(message, emoji);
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
    }, () => chat?.jid ?? null);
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
        outbox.clear();
        uploads.clear();
        selectConversation(null);
      }
      reportActiveChat();
    };
    const onDiscard = (event: Event): void => media.discard((event as CustomEvent<Message>).detail);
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
      if (waState === 'connected' && olderPhase === 'offline') olderPhase = 'idle';
      reportActiveChat();
    };
    const stopAccount = onAccountChange((change) => {
      if (change.type !== 'reset') return;
      cache.clear();
      outbox.clear();
      uploads.clear();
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
    window.addEventListener('wa-attachment-discard', onDiscard);
    document.addEventListener('visibilitychange', onFocus);
    document.addEventListener('scroll', onScroll, true);
    const stopEvents = startConversationEvents(native, {
      activeChat: () => (locked ? null : chat),
      upsertIncoming: (message) => {
        outbox.put(message);
        if (!historical) setMessages(merge(message.chat_jid, receiveInWindow(messages, message, historical)));
        if (!message.from_me) {
          presence = { ...presence, typing: false };
          pendingRead = true;
          if (atConversationBottom()) markReadIfVisible();
        }
      },
      applyStatus: (event) => { const next = applyStatusEvent(messages, event); next.filter((m) => event.ids.includes(m.id)).forEach((m) => outbox.put(m)); setMessages(next); },
      removeMessage: (jid, id) => {
        outbox.remove(jid, id); uploads.remove(id); cache.delete(jid);
        if (chat?.jid === jid) { if (pinned?.id === id) pinned = null; setMessages(removeMessage(messages, id)); }
      },
      applyReaction: (id, next) => {
        reactions.applyEvent(id, next);
        setMessages(applyReactionEvent(messages, id, next));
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
      window.removeEventListener('wa-attachment-discard', onDiscard);
      document.removeEventListener('visibilitychange', onFocus);
      document.removeEventListener('scroll', onScroll, true);
      stopPresence();
      stopEvents();
      stopMedia();
      demoTimers.forEach((timer) => clearTimeout(timer));
      cache.clear();
      outbox.clear();
      if (native && chat && !isReadOnlyKind(chat.kind) && online) {
        void waSetTyping(chat.jid, false).catch(() => {});
      }
    };
  }
  return {
    get historical() { return historical; },
    recent, around, retryMessage, isRetrying: (message: Message) => uploads.isRetrying(message.id) || outbox.isRetrying(message.chat_jid, message.id),
    get chat() { return chat; },
    get messages() { return messages; },
    get nextBefore() { return nextBefore; },
    get loadingOlder() { return loadingOlder; },
    get olderPhase() { return olderPhase; },
    get loadingFirst() { return loadingFirst; },
    get loadError() { return loadError; },
    get actionError() { return actionError; },
    get replyTo() { return replyTo; },
    get pinned() { return pinned; },
    get presence() { return presence; },
    openSelection,
    loadOlder,
    retryOlder,
    retryFirstPage,
    send,
    sendMedia: media.pick,
    sendDropped: media.send,
    removeAttachment: media.remove,
    setMessages,
    scheduleDemoVoice,
    toggleStar: media.toggleStar,
    react,
    setReply,
    setTyping,
    clearActionError,
    getDraft,
    setDraft,
    start,
  };
}
