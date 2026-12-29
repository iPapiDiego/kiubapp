import { waSetActiveChat } from '../lib/tauri/notifications';
import { waSetTyping } from '../lib/tauri/wa';
import * as waTauri from '../lib/tauri/wa';
import type {
  ChatPresenceState, Message, PinnedMessage, PresenceEvent,
} from '../types/wa';
import { onAccountChange } from './account-reset';
import { applyDeletion } from './action-rules';
import { rejectedAttachmentsNotice } from './attachment-errors';
import { clearChatCalls } from './chat-calls';
import {
  activatePanel, activePanel, onActivePanelChange, onPanelChange, onPanelsReset, panelSelection,
  resetConversationPanels, selectConversation, singlePanelOpen, type ChatSelection, type PanelSide,
} from './conversation-bus';
import {
  startConversationCacheEvents, trimWhileSaving, type ConversationCache,
} from './conversation-cache';
import type { createConversationDrafts } from './conversation-drafts';
import { startConversationEvents } from './conversation-events';
import { applySilentIncoming, isSilentKind } from './conversation-silent';
import { clearHeights } from './conversation-heights';
import { receiveInWindow } from './conversation-history';
import {
  applyReactionEvent, applyStatusEvent, atConversationBottom, chatViewHidden, isReadOnlyKind,
  presenceFromEvent, upsertMessage,
} from './conversation-logic';
import { clearChatMediaCaches, clearStickerCache } from './conversation-media';
import { isClearedByChatEvent, withoutClearedMessages } from './chat-cleared';
import { uploads, type createMediaCommands } from './conversation-media-actions';
import { clearDropped, mediaUi, startMediaEvents } from './conversation-media-state.svelte';
import type { OlderPhase } from './conversation-older';
import type { ConversationOutbox } from './conversation-outbox';
import type { createFailedAttachmentUi } from './failed-attachment-ui';
import { presenceAfterMessage } from './group-authors';
import type { createPaintGate } from './paint-gate';
import { startPresence } from './presence';
import { dropSends } from './undo-send';
import { watchPendingRead } from './conversation-read-watch';
import type { createReactions } from './conversation-reactions';
import { SPLIT_WRITE } from './split-flags';
import { createSplitPanelMode, type SplitPanelModeDriver } from './split-panel-mode';
/** Estado y colaboradores del controlador que usa su ciclo de vida. */
export interface ConversationLifecycleHost {
  native: boolean;
  side: PanelSide;
  /** Raíz del panel para medir su registro de mensajes y escuchar su scroll. */
  root?: () => ParentNode | null;
  get painted(): boolean; get online(): boolean; get historical(): boolean;
  get chat(): ChatSelection | null; set chat(value: ChatSelection | null);
  get waState(): string | null; set waState(value: string | null);
  get locked(): boolean; set locked(value: boolean);
  get presence(): ChatPresenceState; set presence(value: ChatPresenceState);
  get olderPhase(): OlderPhase; set olderPhase(value: OlderPhase);
  get pendingRead(): boolean; set pendingRead(value: boolean);
  get messages(): Message[]; set messages(value: Message[]);
  get pinned(): PinnedMessage | null; set pinned(value: PinnedMessage | null);
  get demoTimers(): ReturnType<typeof setTimeout>[];
  setActionError(message: string): void;
  openSelection(selection: ChatSelection | null): void;
  clearConversation(): void;
  markReadIfVisible(): boolean;
  apply(change: (list: Message[]) => Message[]): void;
  merge(jid: string, list: Message[]): Message[];
  subscribePresence(): void;
  reportActiveChat(): void;
  drafts: ReturnType<typeof createConversationDrafts>;
  failedUi: ReturnType<typeof createFailedAttachmentUi>;
  media: ReturnType<typeof createMediaCommands>;
  reactions: ReturnType<typeof createReactions>;
  cache: ConversationCache;
  outbox: ConversationOutbox;
  gate: ReturnType<typeof createPaintGate>;
  isActive(): boolean;
  isLastPanel(): boolean;
}
interface LivePanel { side: PanelSide; host: ConversationLifecycleHost }
const livePanels = new Set<LivePanel>();
let stopPresenceAll: (() => void) | null = null;
let stopMediaAll: (() => void) | null = null;
let stopSaverAll: (() => void) | null = null;
let stopCacheEvents: (() => void) | null = null;
let stopDroppedListener: (() => void) | null = null;
let stopSplitPanels: (() => void) | null = null;
let splitModeDriver: SplitPanelModeDriver | null = null;
let shellLocked = typeof document !== 'undefined'
  && document.documentElement?.dataset?.locked === 'true';
const handledUnlockEvents = new WeakSet<object>();
const startedDrafts = new WeakSet<object>();
const handledLockEvents = new WeakSet<object>();
const handledAccountChanges = new WeakSet<object>();
const handledAccountInvalidations = new WeakMap<object, Set<ConversationLifecycleHost>>();

/** Indica si el otro panel tiene una conversación abierta. */
export function otherPanelHasChat(side: PanelSide): boolean {
  for (const panel of livePanels) {
    if (panel.side !== side && panel.host.chat !== null) return true;
  }
  return false;
}

function canDropFor(panel: LivePanel): boolean {
  if (!SPLIT_WRITE && panel.side === 'right') return false;
  const chat = panel.host.chat;
  return !!chat && panel.host.painted && !panel.host.locked
    && !isReadOnlyKind(chat.kind) && !chatViewHidden();
}

function activeLivePanel(): LivePanel | null {
  for (const panel of livePanels) if (panel.side === activePanel()) return panel;
  return livePanels.values().next().value ?? null;
}

/** Vuelve a informar al panel activo (el lote de adjuntos cambió de estado). */
export function reportActiveChatNow(): void {
  const panel = activeLivePanel();
  if (panel) panel.host.reportActiveChat();
}

function notifyRejected(host: ConversationLifecycleHost, rejected: unknown[], selected: number): void {
  const notice = rejectedAttachmentsNotice(rejected as never, selected);
  if (notice) host.setActionError(notice);
}

function panelAtPoint(x: number, y: number) {
  for (const panel of livePanels) {
    const chat = panel.host.chat;
    if (!chat) continue;
    const root = panel.host.root?.() as (ParentNode & {
      hidden?: boolean;
      getBoundingClientRect?: () => { left: number; right: number; top: number; bottom: number; width: number; height: number };
    }) | null | undefined;
    const rect = root?.getBoundingClientRect?.();
    if (!rect || root?.hidden === true || rect.right <= rect.left || rect.bottom <= rect.top) continue;
    if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
      return { side: panel.side, chatJid: chat.jid, canDrop: canDropFor(panel) };
    }
  }
  return null;
}

function dropRejectedNotice(reason: string): string {
  if (reason === 'other_chat') {
    return 'No se añadieron los archivos: hay adjuntos en espera del otro chat.';
  }
  if (reason === 'read_only') return 'Este panel no acepta archivos.';
  return 'No se añadieron los archivos. Inténtalo de nuevo sobre el chat.';
}

function reportDropRejected(reason: string, chatJid: string | null): void {
  let panel: LivePanel | null = null;
  if (chatJid) {
    for (const candidate of livePanels) {
      if (candidate.host.chat?.jid === chatJid) { panel = candidate; break; }
    }
  }
  panel ??= activeLivePanel();
  panel?.host.setActionError(dropRejectedNotice(reason));
}

function startGlobalMedia(native: boolean): () => void {
  return startMediaEvents(
    native,
    () => {
      const panel = activeLivePanel();
      return panel ? canDropFor(panel) : false;
    },
    () => activeLivePanel()?.host.chat?.jid ?? null,
    (rejected, selected) => {
      const panel = activeLivePanel();
      if (panel) notifyRejected(panel.host, rejected, selected);
    },
    (jid) => {
      const targetJid = jid ?? activeLivePanel()?.host.chat?.jid ?? null;
      let found: LivePanel | null = null;
      if (targetJid) {
        for (const panel of livePanels) {
          if (panel.host.chat?.jid === targetJid) { found = panel; break; }
        }
      } else {
        found = activeLivePanel();
      }
      if (!found) return null;
      const panel = found;
      return {
        canDrop: () => canDropFor(panel),
        onRejected: (rejected: unknown[], selected: number) => notifyRejected(panel.host, rejected, selected),
      };
    },
    {
      singlePanel: () => singlePanelOpen(),
      panelAt: (x, y) => panelAtPoint(x, y),
      activate: (side) => activatePanel(side),
      onDropRejected: (reason, chatJid) => reportDropRejected(reason, chatJid),
      blocked: () => splitModeDriver?.blocked() === true,
      onDragStart: () => splitModeDriver?.sync(),
    },
  );
}

function acquirePanel(panel: LivePanel): void {
  livePanels.add(panel);
  if (!stopCacheEvents) {
    const merge = (jid: string, list: readonly Message[]) => {
      const live = livePanels.values().next().value as LivePanel | undefined;
      return live ? live.host.merge(jid, [...list]) : [...list];
    };
    stopCacheEvents = startConversationCacheEvents(panel.host.native, panel.host.cache, merge);
  }
  if (!stopSplitPanels) {
    // Abrir o cerrar el segundo panel cambia la exigencia de destino en Rust.
    const send = (waTauri as unknown as {
      waSetSplitPanels?: (twoPanels: boolean) => Promise<void>;
    }).waSetSplitPanels;
    if (typeof send === 'function') {
      const driver = createSplitPanelMode({
        twoPanels: () => panelSelection('left') !== null && panelSelection('right') !== null,
        send: (two) => send(two),
        locked: () => shellLocked || document.documentElement?.dataset?.locked === 'true',
      });
      splitModeDriver = driver;
      const update = (): void => driver.sync();
      const offLeft = onPanelChange('left', update);
      const offRight = onPanelChange('right', update);
      const offReset = onPanelsReset(update);
      stopSplitPanels = () => { offLeft(); offRight(); offReset(); };
      driver.sync();
    }
  }
  if (!stopPresenceAll) stopPresenceAll = startPresence();
  if (!stopMediaAll) stopMediaAll = startGlobalMedia(panel.host.native);
  if (!stopSaverAll) {
    const cache = panel.host.cache;
    stopSaverAll = trimWhileSaving(cache, () => {
      const jids: (string | null)[] = [];
      for (const live of livePanels) jids.push(live.host.chat?.jid ?? null);
      return jids;
    });
  }
  if (!stopDroppedListener && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onDroppedCleared = (): void => reportActiveChatNow();
    window.addEventListener('wa-media-dropped-cleared', onDroppedCleared);
    stopDroppedListener = () => window.removeEventListener('wa-media-dropped-cleared', onDroppedCleared);
  }
}

function releasePanel(panel: LivePanel): void {
  livePanels.delete(panel);
  if (livePanels.size === 0) {
    stopCacheEvents?.(); stopCacheEvents = null;
    stopPresenceAll?.();
    stopPresenceAll = null;
    stopMediaAll?.();
    stopMediaAll = null;
    stopSaverAll?.();
    stopSaverAll = null;
    stopDroppedListener?.();
    stopDroppedListener = null;
    stopSplitPanels?.();
    stopSplitPanels = null;
    splitModeDriver?.dispose();
    splitModeDriver = null;
  }
}

/** Arranque, listeners, bloqueo, cambio de cuenta y limpieza del controlador. */
export function createConversationLifecycle(host: ConversationLifecycleHost) {
  function start(): () => void {
    if (host.native) {
      host.waState = document.documentElement.dataset.waState ?? null;
      host.locked = document.documentElement.dataset.locked !== 'false';
    } else {
      host.waState = 'connected';
      host.locked = false;
    }
    const panel: LivePanel = { side: host.side, host };
    acquirePanel(panel);
    if (!startedDrafts.has(host.drafts)) {
      startedDrafts.add(host.drafts);
      host.drafts.start();
    }
    host.failedUi.start();
    const offPanel = onPanelChange(host.side, (selection, meta) => {
      if (meta?.swap) return;
      host.openSelection(selection);
    });
    const offActive = onActivePanelChange((side) => {
      if (side !== host.side) return;
      host.reportActiveChat();
      if (host.pendingRead && atConversationBottom(host.root?.() ?? null)) host.markReadIfVisible();
    });
    const onLock = (event: Event): void => {
      const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      shellLocked = nextLocked;
      if (nextLocked === host.locked) return;
      host.locked = nextLocked;
      host.failedUi.invalidate(); if (!host.locked && host.chat) host.failedUi.open(host.chat.jid);
      if (host.locked) {
        const split = livePanels.size > 1;
        if (split) {
          const first = !handledLockEvents.has(event);
          if (first) {
            handledLockEvents.add(event);
            dropSends();
            host.drafts.clearAll();
            host.cache.clear();
            clearHeights();
            host.outbox.clear();
            uploads.clear();
            clearChatCalls();
            resetConversationPanels(false);
          }
          const active = host.chat;
          if (host.native && active && !isReadOnlyKind(active.kind)) {
            void waSetTyping(active.jid, false).catch(() => {});
          }
          if (host.chat) {
            host.chat = null;
            host.clearConversation();
          }
        } else {
          const active = host.chat;
          if (host.native && active && !isReadOnlyKind(active.kind)) {
            void waSetTyping(active.jid, false).catch(() => {});
          }
          dropSends();
          host.chat = null;
          host.clearConversation();
          host.drafts.clearAll();
          host.cache.clear();
          clearHeights();
          host.outbox.clear();
          uploads.clear();
          clearChatCalls();
          selectConversation(null);
        }
      }
      if (!nextLocked && !handledUnlockEvents.has(event)) {
        handledUnlockEvents.add(event);
        // Al desbloquear se reenvía siempre el modo actual antes de aceptar arrastres.
        splitModeDriver?.resend();
      }
      host.reportActiveChat();
    };
    const onDiscard = (event: Event): void => {
      const message = (event as CustomEvent<Message>).detail;
      if (!message || host.locked || host.chat?.jid !== message.chat_jid) return;
      host.media.discard(message);
    };
    const stopReading = watchPendingRead(
      () => host.pendingRead, host.markReadIfVisible, host.root?.() ?? null,
    );
    const onViewChange = (): void => {
      if (!host.isActive()) return;
      host.drafts.flushAll(); clearDropped(undefined, false);
      mediaUi.dropped = [];
      mediaUi.droppedChatJid = undefined;
      host.reportActiveChat();
    };
    const onState = (event: Event): void => {
      const state = (event as CustomEvent<{ state?: string }>).detail?.state;
      const wasOnline = host.online;
      if (typeof state === 'string') host.waState = state;
      if (!host.online) host.presence = { typing: false, online: null };
      else if (!wasOnline) host.subscribePresence();
      if (host.waState === 'connected') { host.setActionError(''); host.drafts.connected(host.chat?.jid); }
      if (host.waState === 'connected' && host.olderPhase === 'offline') host.olderPhase = 'idle';
      host.reportActiveChat();
    };
    const stopAccount = onAccountChange((change) => {
      if (change.type !== 'reset') return;
      // El cambio de cuenta invalida la recuperación de adjuntos de TODOS los paneles.
      let invalidated = handledAccountInvalidations.get(change);
      if (!invalidated) {
        invalidated = new Set();
        handledAccountInvalidations.set(change, invalidated);
      }
      for (const panel of livePanels) {
        if (invalidated.has(panel.host)) continue;
        invalidated.add(panel.host);
        panel.host.failedUi.invalidate();
      }
      if (!invalidated.has(host)) {
        invalidated.add(host);
        host.failedUi.invalidate();
      }
      const first = !handledAccountChanges.has(change);
      if (first) {
        handledAccountChanges.add(change);
        host.cache.clear();
        clearHeights();
        host.outbox.clear();
        uploads.clear();
        clearStickerCache();
        dropSends();
        host.drafts.clearAll();
        clearChatCalls();
      }
      const active = host.chat;
      if (host.native && active && !isReadOnlyKind(active.kind) && host.online) {
        void waSetTyping(active.jid, false).catch(() => {});
      }
      if (host.chat) {
        host.chat = null;
        host.clearConversation();
      }
      resetConversationPanels(true);
      host.reportActiveChat();
    });
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden' && host.isActive()) host.drafts.flushAll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('shell-view-changed', onViewChange);
    window.addEventListener('wa-state-change', onState);
    window.addEventListener('wa-attachment-discard', onDiscard);
    const stopEvents = startConversationEvents(host.native, {
      activeChat: () => (host.locked ? null : host.chat),
      upsertIncoming: (message) => {
        if (host.locked || host.chat?.jid !== message.chat_jid) return;
        if (isSilentKind(message)) { applySilentIncoming(host, message); return; }
        host.outbox.put(message); host.failedUi.upsert(message);
        if (!host.historical) host.apply((list) => host.merge(message.chat_jid, receiveInWindow(list, message, false)));
        if (!message.from_me) {
          host.presence = presenceAfterMessage(host.presence, message.sender_jid);
          host.pendingRead = true;
          if (atConversationBottom(host.root?.() ?? null)) host.markReadIfVisible();
        }
      },
      applyEdit: (message) => {
        if (host.locked || host.chat?.jid !== message.chat_jid) return;
        if (message.edited) host.outbox.remove(message.chat_jid, message.id);
        host.apply((list) => (list.some((item) => item.id === message.id) ? upsertMessage(list, message) : list));
      },
      applyStatus: (event) => {
        if (host.locked || !host.chat || (event.chat_jid && event.chat_jid !== host.chat.jid)) return;
        host.failedUi.status(event); host.apply((list) => applyStatusEvent(list, event));
        host.messages.filter((m) => event.ids.includes(m.id)).forEach((m) => host.outbox.put(m));
      },
      removeMessage: (jid, id, removed) => {
        host.cache.markRemoved(jid, id); host.outbox.remove(jid, id); uploads.remove(id);
        if (host.locked || host.chat?.jid !== jid) return;
        if (host.pinned?.id === id) host.pinned = null;
        host.apply((list) => applyDeletion(list, id, removed));
      },
      applyReaction: (id, next) => {
        if (host.locked || !host.chat) return;
        host.reactions.applyEvent(id, next);
        host.apply((list) => applyReactionEvent(list, id, next));
      },
      applyPinned: (next) => {
        if (host.locked || !host.chat) return;
        host.pinned = next;
      },
      applyPresence: (event: PresenceEvent) => {
        if (host.locked || host.chat?.jid !== event.jid) return;
        host.presence = presenceFromEvent(host.chat.kind, event);
      },
      applyChatCleared: (event) => {
        if (host.locked || host.chat?.jid !== event.chat_jid) return;
        host.cache.markCleared(event.chat_jid, event.before); clearChatMediaCaches(event.chat_jid);
        for (const message of host.messages) {
          if (!isClearedByChatEvent(message, event)) continue;
          host.outbox.remove(event.chat_jid, message.id);
          uploads.remove(message.id);
          if (host.pinned?.id === message.id) host.pinned = null;
        }
        // Siempre queda en el diario: una primera página en vuelo también se filtra.
        host.apply((list) => withoutClearedMessages(list, event));
      },
    });
    const initial = panelSelection(host.side);
    if (initial) host.openSelection(initial);
    return () => {
      const last = host.isLastPanel();
      const stoppedChat = host.chat;
      if (last) dropSends();
      host.failedUi.stop();
      if (last) host.drafts.dispose();
      offPanel(); offActive();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('shell-view-changed', onViewChange);
      window.removeEventListener('wa-state-change', onState);
      stopAccount();
      if (last && host.native) void waSetActiveChat(null).catch(() => {});
      window.removeEventListener('wa-attachment-discard', onDiscard);
      stopReading(); host.gate.cancel();
      stopEvents();
      host.demoTimers.forEach((timer) => clearTimeout(timer));
      if (last) { host.cache.clear(); host.outbox.clear(); }
      if (host.native && stoppedChat && !isReadOnlyKind(stoppedChat.kind) && host.online) {
        void waSetTyping(stoppedChat.jid, false).catch(() => {});
      }
      releasePanel(panel);
    };
  }
  return { start };
}
