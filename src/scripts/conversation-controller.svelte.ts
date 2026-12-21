import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  waMarkRead, waMessagesList, waReact, waSendText, waSetTyping, waSubscribePresence,
} from '../lib/tauri/wa';
import type {
  Message, MessageDeletedEvent, MessageStatusEvent, PresenceEvent, ReactionEvent,
} from '../types/wa';
import {
  currentConversation, onConversationChange, type ChatSelection,
} from './conversation-bus';
import { demoConversation } from './conversation-demo';
import {
  applyReactionEvent, applyStatusEvent, createPendingMessage, DraftStore, messageIdForClient,
  reconcileSent, removeMessage, sortMessages, toggleMyReaction, upsertMessage,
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
  const drafts = new DraftStore();

  function clearConversation(): void {
    revision += 1;
    demoTimers.forEach((timer) => clearTimeout(timer));
    demoTimers = [];
    messages = [];
    nextBefore = null;
    replyTo = null;
    pinned = null;
    presence = { typing: false, online: null };
    loadingOlder = false;
  }

  function canMarkRead(): boolean {
    if (!native || !chat || locked) return false;
    const area = document.querySelector<HTMLElement>('#shell-content-area');
    const view = document.querySelector<HTMLElement>('#chats-view');
    if (area?.hidden || view?.hidden) return false;
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return false;
    return true;
  }

  function markReadIfVisible(): void {
    if (!canMarkRead() || !chat) return;
    void waMarkRead(chat.jid).catch(() => {});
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

  function openSelection(selection: ChatSelection | null): void {
    if (!selection) {
      chat = null;
      clearConversation();
      return;
    }
    if (locked) return;
    if (chat && chat.jid === selection.jid) {
      if (chat.name !== selection.name || chat.kind !== selection.kind) chat = { ...selection };
      return;
    }
    chat = { ...selection };
    clearConversation();
    const current = ++revision;
    if (!native) {
      const demo = demoConversation(selection);
      messages = demo.messages;
      nextBefore = demo.nextBefore;
      pinned = demo.pinned;
      presence = demo.presence;
      return;
    }
    void waSubscribePresence(selection.jid).catch(() => {});
    markReadIfVisible();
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

  async function send(rawText: string): Promise<void> {
    const active = chat;
    if (!active || !rawText.trim()) return;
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
      const id = pending.id;
      const schedule = (delay: number, status: 'sent' | 'delivered' | 'read') => {
        demoTimers.push(setTimeout(() => {
          if (chat?.jid !== active.jid) return;
          messages = applyStatusEvent(messages, { ids: [id], status });
        }, delay));
      };
      schedule(450, 'sent');
      schedule(1000, 'delivered');
      schedule(1600, 'read');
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

  function react(message: Message, emoji: string): void {
    const active = chat;
    if (!active) return;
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
    replyTo = message;
  }

  function setTyping(typing: boolean): void {
    if (!native || !chat) return;
    void waSetTyping(chat.jid, typing).catch(() => {});
  }

  function getDraft(jid: string): string {
    return drafts.get(jid);
  }

  function setDraft(jid: string, value: string): void {
    drafts.set(jid, value);
  }

  function start(): () => void {
    locked = native ? document.documentElement.dataset.locked !== 'false' : false;
    const off = onConversationChange((selection) => openSelection(selection));
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (nextLocked === locked) return;
      locked = nextLocked;
      if (locked) {
        const active = chat;
        if (native && active) void waSetTyping(active.jid, false).catch(() => {});
        chat = null;
        clearConversation();
        drafts.clearAll();
      } else {
        const selection = currentConversation();
        if (selection) openSelection(selection);
      }
    };
    const onFocus = (): void => markReadIfVisible();
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    let disposed = false;
    const listeners: UnlistenFn[] = [];
    const addListener = (fn: UnlistenFn): void => {
      if (disposed) fn();
      else listeners.push(fn);
    };
    if (native) {
      const activeChat = (): ChatSelection | null => (locked ? null : chat);
      void Promise.all([
        listen<{ message?: Message }>('wa://message-upsert', ({ payload }) => {
          const active = activeChat();
          const message = payload?.message;
          if (!active || !message || message.chat_jid !== active.jid) return;
          messages = upsertMessage(messages, message);
          if (!message.from_me) {
            presence = { ...presence, typing: false };
            markReadIfVisible();
          }
        }),
        listen<MessageStatusEvent>('wa://message-status', ({ payload }) => {
          const active = activeChat();
          if (!active || !payload || payload.chat_jid !== active.jid) return;
          if (!Array.isArray(payload.ids)) return;
          messages = applyStatusEvent(messages, payload);
        }),
        listen<MessageDeletedEvent>('wa://message-deleted', ({ payload }) => {
          const active = activeChat();
          if (!active || !payload || payload.chat_jid !== active.jid) return;
          if (typeof payload.id !== 'string') return;
          messages = removeMessage(messages, payload.id);
        }),
        listen<ReactionEvent>('wa://reaction', ({ payload }) => {
          const active = activeChat();
          if (!active || !payload || payload.chat_jid !== active.jid) return;
          if (typeof payload.message_id !== 'string' || !Array.isArray(payload.reactions)) return;
          messages = applyReactionEvent(messages, payload.message_id, payload.reactions);
        }),
        listen<PresenceEvent>('wa://presence', ({ payload }) => {
          const active = activeChat();
          if (!active || !payload || payload.jid !== active.jid) return;
          presence = {
            typing: payload.typing === true,
            online: payload.online ?? presence.online,
          };
        }),
      ])
        .then((fns) => fns.forEach(addListener))
        .catch(() => {});
    }
    const initial = currentConversation();
    if (initial) openSelection(initial);
    return () => {
      disposed = true;
      off();
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      listeners.forEach((unlisten) => unlisten());
      demoTimers.forEach((timer) => clearTimeout(timer));
      if (native && chat) void waSetTyping(chat.jid, false).catch(() => {});
    };
  }

  return {
    get chat() {
      return chat;
    },
    get messages() {
      return messages;
    },
    get nextBefore() {
      return nextBefore;
    },
    get loadingOlder() {
      return loadingOlder;
    },
    get replyTo() {
      return replyTo;
    },
    get pinned() {
      return pinned;
    },
    get presence() {
      return presence;
    },
    openSelection,
    loadOlder,
    send,
    react,
    setReply,
    setTyping,
    getDraft,
    setDraft,
    start,
  };
}
