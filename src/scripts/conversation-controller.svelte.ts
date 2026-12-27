import { waSetActiveChat } from '../lib/tauri/notifications';
import {
  waClearDropped, waEnqueueDropped, waSetTyping, waSubscribePresence,
} from '../lib/tauri/wa';
import type { ChatPresenceState, Message, PinnedMessage } from '../types/wa';
import { ConversationCache } from './conversation-cache';
import { clientIdFromMessageId, ConversationOutbox } from './conversation-outbox';
import { createTextSender, type TextSenderHost } from './conversation-text';
import { releaseSend } from './undo-send';
import { createConversationDrafts } from './conversation-drafts';
import { createFailedAttachmentUi } from './failed-attachment-ui';
import { retryForward } from './forward.svelte'; import { takePrivateReply } from './private-reply';
import {
  activePanel, chatMergeTarget, movingPanelChatJid, singlePanelOpen,
  type ChatSelection, type PanelSide,
} from './conversation-bus';
import {
  registerSideMediaHost, registerSideReactionHost, registerSideTextHost, registerSwapParticipant,
  mediaHostForChat, reactionHostForChat, textHostForChat, type ControllerSwapState,
} from './conversation-panel-swap';
import { demoConversation } from './conversation-demo';
import { createMediaCommands, sendTurn, uploads, type MediaActionHost } from './conversation-media-actions';
import { clearMediaUi, mediaUi } from './conversation-media-state.svelte';
import { createReactions } from './conversation-reactions';
import {
  applyStatusEvent, chatViewHidden, createLiveJournal, isReadOnlyKind, sortMessages,
} from './conversation-logic';
import {
  canRetryOlder, mergeOlderMessages, runLoadOlderInPanel, type OlderPhase,
} from './conversation-older';
import { createPaintGate } from './paint-gate';
import { readDemoHistory } from './demo-history';
import {
  createConversationLifecycle, otherPanelHasChat, reportActiveChatNow,
} from './conversation-controller-lifecycle';
import { createConversationPages, nextRevision, type ConversationPagesHost } from './conversation-controller-pages';
import { recordingVoiceChatJid } from './conversation-panel-voice';
import { SPLIT_WRITE } from './split-flags';

interface ControllerRef { chatJid: () => string | null; locked: () => boolean }
interface SharedResources {
  native: boolean;
  drafts: ReturnType<typeof createConversationDrafts>;
  cache: ConversationCache;
  outbox: ConversationOutbox;
}

const liveControllers = new Map<object, ControllerRef>();
/** Vista actual de cada panel para resolver respuestas en curso tras un intercambio. */
const pagesHosts = new Map<PanelSide, ConversationPagesHost>();
function pagesHostForChat(jid: string): ConversationPagesHost | null {
  for (const host of pagesHosts.values()) {
    if (host.chat?.jid === jid) return host;
  }
  return null;
}
let sharedResources: SharedResources | null = null;
/** Cita en curso de un chat que se traslada de panel al cerrar el izquierdo. */
const carriedReplies = new Map<string, Message>();

function acquireShared(native: boolean, token: object, ref: ControllerRef): SharedResources {
  liveControllers.set(token, ref);
  if (!sharedResources) {
    const drafts = createConversationDrafts(
      native,
      (jid) => {
        for (const item of liveControllers.values()) if (item.chatJid() === jid) return true;
        return false;
      },
      () => {
        for (const item of liveControllers.values()) if (item.locked()) return true;
        return false;
      },
    );
    sharedResources = {
      native, drafts, cache: new ConversationCache(), outbox: new ConversationOutbox(),
    };
  }
  return sharedResources;
}

/** Estado y efectos de la conversación de un panel, separado de la vista Svelte. */
export function createConversationController(
  native: boolean,
  side: PanelSide = 'left',
  root?: () => ParentNode | null,
) {
  let chat = $state<ChatSelection | null>(null);
  let messages = $state<Message[]>([]);
  let nextBefore = $state<string | null>(null);
  let loadingOlder = $state(false);
  let loadingFirst = $state(false);
  let loadError = $state(false);
  let replyTo = $state<Message | null>(null);
  let pinned = $state<PinnedMessage | null>(null);
  let presence = $state<ChatPresenceState>({ typing: false, online: null });
  let waState = $state<string | null>(native ? null : 'connected');
  let locked = $state(native);
  let actionError = $state('');
  let revision = nextRevision(); let aroundRevision = nextRevision();
  // La conversación ya puede montarse: hasta entonces no se ve ni cuenta como leída.
  let painted = $state(true);
  const gate = createPaintGate((value) => { painted = value; });
  let demoTimers: ReturnType<typeof setTimeout>[] = [];
  let pendingRead = false; let readOnPaint = false; // la primera página llegó con el hueco aún vacío
  const token = {};
  const shared = acquireShared(native, token, {
    chatJid: () => chat?.jid ?? null,
    locked: () => locked,
  });
  const drafts = shared.drafts;
  const cache = shared.cache;
  const outbox = shared.outbox;
  let journal = createLiveJournal<Message[]>();
  let historical = $state(false);
  let olderPhase = $state<OlderPhase>('idle');
  const online = $derived(waState === 'connected');
  const merge = (jid: string, list: Message[]): Message[] => uploads.merge(jid, outbox.merge(jid, list));
  function rememberActive(): void {
    if (!native || locked || !chat || historical || loadingFirst) return;
    cache.set(chat.jid, { messages, nextBefore });
  }
  function clearConversation(preserveDroppedFor?: string | null): void {
    revision = nextRevision();
    demoTimers.forEach((timer) => clearTimeout(timer));
    demoTimers = [];
    messages = []; nextBefore = null; replyTo = null; historical = false;
    pinned = null; loadingOlder = false; loadingFirst = false; loadError = false;
    actionError = ''; olderPhase = 'idle';
    if (!otherPanelHasChat(side)) clearMediaUi(preserveDroppedFor);
    journal.clear();
    presence = { typing: false, online: null };
    pendingRead = readOnPaint = false;
  }
  const pagesHost: ConversationPagesHost = {
    native,
    isActive: () => activePanel() === side,
    get chat() { return chat; },
    get locked() { return locked; },
    get painted() { return painted; },
    get revision() { return revision; }, set revision(value) { revision = value; },
    get aroundRevision() { return aroundRevision; }, set aroundRevision(value) { aroundRevision = value; },
    get loadingFirst() { return loadingFirst; }, set loadingFirst(value) { loadingFirst = value; },
    get loadingOlder() { return loadingOlder; }, set loadingOlder(value) { loadingOlder = value; },
    get loadError() { return loadError; }, set loadError(value) { loadError = value; },
    get historical() { return historical; }, set historical(value) { historical = value; },
    get messages() { return messages; }, set messages(value) { messages = value; },
    get nextBefore() { return nextBefore; }, set nextBefore(value) { nextBefore = value; },
    get pinned() { return pinned; }, set pinned(value) { pinned = value; },
    get olderPhase() { return olderPhase; }, set olderPhase(value) { olderPhase = value; },
    get pendingRead() { return pendingRead; }, set pendingRead(value) { pendingRead = value; },
    get readOnPaint() { return readOnPaint; }, set readOnPaint(value) { readOnPaint = value; },
    get journal() { return journal; },
    merge, rememberActive,
  };
  const pages = createConversationPages(pagesHost, (jid) => pagesHostForChat(jid));
  function isReadOnly(): boolean {
    return chat !== null && isReadOnlyKind(chat.kind);
  }
  function reportActiveChat(): void {
    if (!native || activePanel() !== side) return;
    const open = !locked && chat && !chatViewHidden() ? chat.jid : null;
    // Con dos paneles, la grabación sigue ligada a su chat aunque el activo sea el otro.
    // Con un solo panel no se envía: todo funciona exactamente como antes.
    const voiceChatJid = open && !singlePanelOpen() ? recordingVoiceChatJid() : null;
    void waSetActiveChat(open, voiceChatJid ?? undefined).catch(() => {});
    // Con adjuntos en espera, cambiar el alcance en Rust borraría el lote del otro panel.
    if (!open || mediaUi.dropped.length === 0) {
      const accepts = Boolean(
        open && chat && !isReadOnlyKind(chat.kind) && (SPLIT_WRITE || side !== 'right'),
      );
      void waClearDropped(accepts, undefined, open).catch(() => {});
    }
  }
  function openSelection(selection: ChatSelection | null): void {
    if (!selection) {
      if (!chat) return;
      if (movingPanelChatJid() === chat.jid && replyTo) carriedReplies.set(chat.jid, replyTo);
      drafts.flush(chat.jid);
      if (typingSent) setTyping(false);
      chat = null;
      clearConversation();
      reportActiveChat();
      return;
    }
    if (locked) return;
    if (chat && chat.jid === selection.jid) {
      if (chat.name !== selection.name || chat.kind !== selection.kind || !!chat.archived !== !!selection.archived) chat = { ...selection };
      return;
    }
    const merging = chat !== null && chatMergeTarget(chat.jid) === selection.jid;
    const mergedReply = merging ? replyTo : null;
    if (chat) {
      if (merging) {
        const movable = drafts as typeof drafts & { move?: (from: string, to: string) => void };
        if (typeof movable.move === 'function') {
          movable.move(chat.jid, selection.jid);
        } else {
          const moved = drafts.get(chat.jid);
          if (moved && !drafts.get(selection.jid)) drafts.set(selection.jid, moved);
        }
        if (mediaUi.dropped.length > 0 && mediaUi.droppedChatJid === chat.jid) {
          mediaUi.droppedChatJid = selection.jid;
        }
      }
      drafts.flush(chat.jid);
    }
    // Antes de cambiar: el «escribiendo» se cierra en el chat donde se abrió.
    if (typingSent) setTyping(false);
    chat = { ...selection };
    drafts.open(selection.jid); clearConversation(selection.jid);
    failedUi.open(selection.jid);
    // Al verse solo se marca si su primera página ya llegó bien mientras tanto.
    gate.hold(() => { if (readOnPaint) { readOnPaint = false; pages.markReadIfVisible(); } });
    const carried = carriedReplies.get(selection.jid);
    if (carried) carriedReplies.delete(selection.jid);
    replyTo = carried ?? mergedReply ?? takePrivateReply(selection.jid);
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
    subscribePresence();
    const cached = cache.get(selection.jid);
    if (cached) {
      messages = merge(selection.jid, cached.messages);
      nextBefore = cached.nextBefore;
      loadingFirst = false;
    } else {
      loadingFirst = true;
    }
    const current = revision;
    void pages.loadFirstPage(current, selection);
  }
  const loadOlder = runLoadOlderInPanel(
    pagesHost,
    (jid) => pagesHostForChat(jid),
    { isOnline: () => online, demoPhase: () => readDemoHistory().older, mergeOlder: mergeOlderMessages },
  );
  function retryOlder(): void {
    if (!canRetryOlder(olderPhase)) return;
    olderPhase = 'idle';
    void loadOlder();
  }
  function finishDemo(id: string, chatJid: string): void {
    ([[450, 'sent'], [1000, 'delivered'], [1600, 'read']] as const).forEach(([delay, status]) => {
      demoTimers.push(setTimeout(() => {
        if (chat?.jid === chatJid) setMessages(applyStatusEvent(messages, { ids: [id], status }));
      }, delay));
    });
  }
  function setMessages(list: Message[]): void {
    messages = list;
    rememberActive();
  }
  function apply(change: (list: Message[]) => Message[]): void {
    journal.record(change);
    setMessages(change(messages));
  }
  /** Solo el chat directo abierto; el sidecar repite la suscripción al volver a estar en línea. */
  function subscribePresence(): void {
    if (native && chat?.kind === 'direct') void waSubscribePresence(chat.jid).catch(() => {});
  }
  function retryMessage(message: Message): void {
    void releaseSend(message.chat_jid);
    if (uploads.has(message.id)) return media.retry(message);
    if (message.forwarded && message.kind !== 'text') return void retryForward(message, clientIdFromMessageId(message.id) ?? '');
    sendQueued(message);
  }
  function sendQueued(message: Message): Promise<void> {
    return outbox.send(message, !native || online, (next, error) => {
      // Si los paneles se intercambiaron durante el envío, pinta en el dueño actual.
      const owner = textHostForChat(next.chat_jid) ?? textSenderHost;
      if (owner.isHistorical()) return;
      owner.setMessages(sortMessages([
        ...owner.getMessages().filter((item) => item.id !== message.id && item.id !== next.id), next,
      ]));
      owner.setActionError(error);
    });
  }
  const textSenderHost: TextSenderHost = {
    native, outbox, getChat: () => chat, getReply: () => replyTo,
    clearReply: () => { replyTo = null; },
    getMessages: () => messages, setMessages: (list) => { setMessages(list); },
    isHistorical: () => historical, recent: pages.recent, isLoadError: () => loadError,
    setActionError: (message) => { actionError = message; },
    clearDraft: (jid) => { drafts.clear(jid); },
    setTyping: (jid) => { void waSetTyping(jid, false).catch(() => {}); },
    scheduleDemo: finishDemo, sendQueued, inTurn: sendTurn,
    ownerFor: (jid) => textHostForChat(jid),
    hold: {
      text: (jid) => drafts.get(jid), add: (jid, id, text) => drafts.hold(jid, id, text),
      remove: (jid, id) => drafts.unhold(jid, id), restore: (jid, id) => drafts.restore(jid, id),
      setReply: (message) => { replyTo = message; },
    },
  };
  const textSender = createTextSender(textSenderHost);
  const mediaHost: MediaActionHost = {
    native,
    get chatJid() { return chat?.jid ?? ''; },
    isCurrent: (jid) => chat?.jid === jid,
    getMessages: () => messages,
    setMessages: (list) => { setMessages(list); },
    getReply: () => replyTo,
    clearReply: () => { replyTo = null; },
    getCaption: (jid) => drafts.get(jid),
    clearDraft: (jid) => { drafts.clear(jid); },
    dropped: () => {
      const jid = chat?.jid ?? '';
      if (!jid) return [];
      // Solo el estado antiguo de dobles de prueba (propiedad ausente) no tiene dueño conocido.
      if (mediaUi.droppedChatJid === undefined) return mediaUi.dropped;
      return mediaUi.droppedChatJid === jid ? mediaUi.dropped : [];
    },
    setDropped: (files, jid) => {
      mediaUi.dropped = files;
      mediaUi.droppedChatJid = files.length > 0 ? jid ?? chat?.jid ?? null : undefined;
    },
    onDroppedCleared: () => { reportActiveChatNow(); },
    scheduleDemo: (id, jid) => finishDemo(id, jid),
    retriesInBubble: true,
    setDraft: (jid, text) => {
      if (locked || !chat) return;
      drafts.set(jid, text);
      window.dispatchEvent(new CustomEvent('wa-draft-restored', { detail: { jid } }));
    },
    prepareText: textSender.prepareText, enqueue: waEnqueueDropped, inTurn: sendTurn,
    setReply: (message) => { replyTo = message; }, setError: (message) => { actionError = message; },
    ownerFor: (jid) => mediaHostForChat(jid),
    forgetChat: (jid) => cache.delete(jid),
  };
  const failedUi = createFailedAttachmentUi(mediaHost, () => locked);
  const media = createMediaCommands(mediaHost, {
    chatKind: () => chat?.kind ?? null,
    offline: () => native && !online,
    setError: (message) => { actionError = message; },
  });
  function scheduleDemoVoice(id: string, jid: string): void { finishDemo(id, jid); }
  const reactionHost = {
    native,
    isOnline: () => online,
    isReadOnly,
    chatJid: () => chat?.jid ?? null,
    isCurrent: (jid: string) => chat?.jid === jid,
    getMessages: () => messages,
    setMessages: (list: Message[]) => { setMessages(list); },
    setError: (message: string) => { actionError = message; },
    clearError: () => { actionError = ''; },
    ownerFor: (jid: string) => reactionHostForChat(jid),
  };
  const reactions = createReactions(reactionHost);
  function react(message: Message, emoji: string): void { reactions.react(message, emoji); }
  function setReply(message: Message | null): void {
    if (locked || !chat || isReadOnly()) return;
    replyTo = message;
  }
  let typingSent = false;
  function setTyping(typing: boolean): void {
    const active = chat;
    if (native && online && active && !isReadOnlyKind(active.kind)) {
      typingSent = typing;
      void waSetTyping(active.jid, typing).catch(() => {});
    }
  }
  function clearActionError(): void { actionError = ''; }
  function getDraft(jid: string): string { return drafts.get(jid); }
  function setDraft(jid: string, value: string): void { drafts.set(jid, value); }

  function snapshotState(): ControllerSwapState {
    return {
      chat, messages, nextBefore, loadingOlder, loadingFirst, loadError, replyTo, pinned,
      presence, actionError, revision, aroundRevision, painted, demoTimers, pendingRead,
      readOnPaint, historical, olderPhase, typingSent, journal,
    };
  }

  function adoptState(state: ControllerSwapState): void {
    // Se mueve la conversación viva tal cual: borrador, cita, adjuntos, texto en
    // espera y lectura siguen en su chat, sin pasar por clearConversation.
    gate.cancel();
    chat = state.chat;
    messages = state.messages;
    nextBefore = state.nextBefore;
    loadingOlder = state.loadingOlder;
    loadingFirst = state.loadingFirst;
    loadError = state.loadError;
    replyTo = state.replyTo;
    pinned = state.pinned;
    presence = state.presence;
    actionError = state.actionError;
    revision = state.revision;
    aroundRevision = state.aroundRevision;
    painted = state.painted;
    demoTimers = state.demoTimers;
    pendingRead = state.pendingRead;
    readOnPaint = state.readOnPaint;
    historical = state.historical;
    olderPhase = state.olderPhase;
    typingSent = state.typingSent;
    journal = state.journal;
    // El hueco de pintado pudo quedar a medias en el controlador anterior: se
    // vuelve a pedir el fotograma para que el chat no se quede en blanco.
    if (chat && !painted) {
      gate.hold(() => {
        if (readOnPaint) {
          readOnPaint = false;
          pages.markReadIfVisible();
        }
      });
    }
  }
  const lifecycle = createConversationLifecycle({
    native,
    side,
    root,
    isActive: () => activePanel() === side,
    isLastPanel: () => liveControllers.size <= 1,
    get chat() { return chat; }, set chat(value) { chat = value; },
    get waState() { return waState; }, set waState(value) { waState = value; },
    get locked() { return locked; }, set locked(value) { locked = value; },
    get painted() { return painted; },
    get online() { return online; },
    get presence() { return presence; }, set presence(value) { presence = value; },
    get olderPhase() { return olderPhase; }, set olderPhase(value) { olderPhase = value; },
    get historical() { return historical; },
    get pendingRead() { return pendingRead; }, set pendingRead(value) { pendingRead = value; },
    get messages() { return messages; }, set messages(value) { messages = value; },
    get pinned() { return pinned; }, set pinned(value) { pinned = value; },
    get demoTimers() { return demoTimers; },
    setActionError: (message) => { actionError = message; },
    openSelection, clearConversation,
    markReadIfVisible: pages.markReadIfVisible,
    apply, merge, subscribePresence, reportActiveChat,
    drafts, failedUi, media, reactions, cache, outbox, gate,
  });
  return {
    get historical() { return historical; },
    recent: pages.recent, around: pages.around, retryMessage, isRetrying: (message: Message) => uploads.isRetrying(message.id) || outbox.isRetrying(message.chat_jid, message.id),
    get chat() { return chat; },
    get painted() { return painted; },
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
    retryFirstPage: pages.retryFirstPage,
    send: textSender.send,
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
    start() {
      pagesHosts.set(side, pagesHost);
      const unregisterSwap = registerSwapParticipant(side, { snapshot: snapshotState, adopt: adoptState });
      const unregisterHost = registerSideTextHost(side, { jid: () => chat?.jid ?? null, host: textSenderHost });
      const unregisterMedia = registerSideMediaHost(side, { jid: () => chat?.jid ?? null, host: mediaHost });
      const unregisterReaction = registerSideReactionHost(side, { jid: () => chat?.jid ?? null, host: reactionHost });
      const stopLifecycle = lifecycle.start();
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        const last = liveControllers.size <= 1;
        if (pagesHosts.get(side) === pagesHost) pagesHosts.delete(side);
        stopLifecycle();
        unregisterSwap();
        unregisterHost();
        unregisterMedia();
        unregisterReaction();
        liveControllers.delete(token);
        if (last) sharedResources = null;
      };
    },
  };
}
