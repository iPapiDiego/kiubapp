import type { UnlistenFn } from '@tauri-apps/api/event';
import {
  listenVoice, waVoiceCancel, waVoicePause, waVoiceResume, waVoiceSend, waVoiceStart,
  waVoiceStatus,
} from '../lib/tauri/voice';
import type { AppPlatform } from '../types';
import type { Message } from '../types/wa';
import type { VoiceStatus } from '../types/voice';
import { reconcileSent, upsertMessage } from './conversation-logic';
import {
  applyVoiceStatus, beginVoiceStart, canPauseVoice, canResumeVoice, canSendVoice,
  createPendingVoiceMessage, demoVoiceLevel, detachVoiceToBackground, initialVoiceView,
  isVoiceError, markVoiceFailed, reduceVoiceStatus, VOICE_MAX_MS, VOICE_SENDING_BUSY_TEXT,
  voiceErrorText, voiceStartDecision, voiceStatusAnnouncement, type VoiceView,
} from './voice-logic';

export interface VoiceRecorderHost {
  native: boolean;
  platform: AppPlatform;
  /** Con `jid`, lee el panel que muestra ese chat (aunque no sea el primero). */
  getMessages: (jid?: string) => Message[];
  setMessages: (messages: Message[], jid?: string) => void;
  getReply: (jid?: string) => Message | null;
  clearReply: (jid?: string) => void;
  scheduleDemo: (id: string, jid: string) => void;
  /** La nota de ese chat no se pudo enviar (para avisar en su panel). */
  onSendError?: (jid: string) => void;
}

const DEMO_TICK_MS = 100;
const DEMO_SEND_DELAY_MS = 450;

/** Único grabador de notas de voz: estado, teclado, envío optimista y ciclo de vida. */
export function createVoiceRecorder(host: VoiceRecorderHost) {
  let view = $state<VoiceView>(initialVoiceView());
  let backgroundSending = $state(false);
  let busyNotice = $state(false);
  let chatJid: string | null = null;
  let starting = false;
  let controlBusy = false;
  let disposed = false;
  let revision = 0;
  let listenRevision = 0;
  let unlistenVoice: UnlistenFn | null = null;
  let sessionJid: string | null = null;
  let recovered = false;
  let demoTimer: ReturnType<typeof setInterval> | undefined;
  let demoSendTimer: ReturnType<typeof setTimeout> | undefined;
  let demoStep = 0;

  function isLocked(): boolean {
    if (!host.native) return false;
    return document.documentElement.dataset.locked !== 'false';
  }

  function stopDemoTimer(): void {
    if (demoTimer !== undefined) clearInterval(demoTimer);
    demoTimer = undefined;
  }

  function stopDemoSendTimer(): void {
    if (demoSendTimer !== undefined) clearTimeout(demoSendTimer);
    demoSendTimer = undefined;
  }

  function applyStatus(status: VoiceStatus): void {
    if (disposed) return;
    const next = applyVoiceStatus(view, backgroundSending, busyNotice, status);
    view = next.view;
    backgroundSending = next.background;
    busyNotice = next.busyNotice;
    if (view.phase === 'idle') {
      sessionJid = null;
      recovered = false;
      stopDemoTimer();
    }
  }

  function handleStatus(status: VoiceStatus): void {
    if (disposed) return;
    if (
      status.state === 'idle' && !isVoiceError(status.error)
      && view.phase === 'idle' && view.error === 'failed' && !backgroundSending
    ) {
      return;
    }
    applyStatus(status);
  }

  function detachForBackground(): boolean {
    const detached = detachVoiceToBackground(view, backgroundSending);
    if (!detached) return false;
    view = detached.view;
    backgroundSending = detached.background;
    busyNotice = detached.busyNotice;
    sessionJid = null;
    recovered = false;
    stopDemoTimer();
    return true;
  }

  async function openVoiceListener(): Promise<void> {
    if (!host.native || disposed) return;
    const rev = ++listenRevision;
    try {
      const off = await listenVoice((status) => {
        if (disposed || rev !== listenRevision) return;
        handleStatus(status);
      });
      if (disposed || rev !== listenRevision) {
        off();
        return;
      }
      unlistenVoice = off;
    } catch {
      // Sin canal de eventos se conserva el estado actual.
    }
  }

  function closeVoiceListener(): void {
    listenRevision += 1;
    if (unlistenVoice) {
      unlistenVoice();
      unlistenVoice = null;
    }
  }

  async function refresh(): Promise<void> {
    if (!host.native || disposed || isLocked()) return;
    const rev = revision;
    try {
      const status = await waVoiceStatus();
      if (disposed || rev !== revision) return;
      applyStatus(status);
      recovered = view.phase !== 'idle' && sessionJid === null && !backgroundSending;
    } catch {
      // Sin respuesta del grabador se conserva el estado actual.
    }
  }

  function startDemo(): void {
    stopDemoTimer();
    stopDemoSendTimer();
    demoStep = 0;
    view = { phase: 'recording', elapsedMs: 0, levels: [], error: null, limited: false };
    demoTimer = setInterval(() => {
      if (disposed || view.phase !== 'recording') return;
      const elapsedMs = Math.min(VOICE_MAX_MS, view.elapsedMs + DEMO_TICK_MS);
      if (elapsedMs >= VOICE_MAX_MS) {
        view = reduceVoiceStatus(view, {
          state: 'paused', elapsed_ms: elapsedMs, level: 0, error: 'limit',
        });
        stopDemoTimer();
        return;
      }
      demoStep += 1;
      view = reduceVoiceStatus(view, {
        state: 'recording', elapsed_ms: elapsedMs, level: demoVoiceLevel(demoStep),
      });
    }, DEMO_TICK_MS);
  }

  async function start(): Promise<void> {
    if (disposed || isLocked()) return;
    const decision = voiceStartDecision(view, backgroundSending, starting);
    if (decision === 'busy') {
      view = initialVoiceView();
      busyNotice = true;
      return;
    }
    if (decision !== 'start') return;
    const jid = chatJid;
    if (!jid) return;
    starting = true;
    const rev = ++revision;
    sessionJid = jid;
    recovered = false;
    busyNotice = false;
    if (!host.native) {
      starting = false;
      startDemo();
      return;
    }
    view = beginVoiceStart();
    try {
      const status = await waVoiceStart(jid);
      if (disposed || rev !== revision) return;
      if (view.phase === 'starting') applyStatus(status);
    } catch {
      if (disposed || rev !== revision) return;
      if (host.native) {
        try {
          const status = await waVoiceStatus();
          if (disposed || rev !== revision) return;
          if (status.state === 'sending') {
            sessionJid = null;
            recovered = false;
            view = initialVoiceView();
            backgroundSending = true;
            busyNotice = true;
            return;
          }
        } catch {
          // Sin estado disponible se muestra el error genérico.
        }
      }
      sessionJid = null;
      view = { ...initialVoiceView(), error: 'failed' };
    } finally {
      starting = false;
    }
  }

  async function pause(): Promise<void> {
    if (disposed || !canPauseVoice(view)) return;
    if (!host.native) {
      view = { ...view, phase: 'paused', error: null, limited: false };
      return;
    }
    if (controlBusy) return;
    controlBusy = true;
    try {
      const status = await waVoicePause();
      if (!disposed) applyStatus(status);
    } catch {
      if (!disposed && view.phase === 'recording') view = { ...view, error: 'failed' };
    } finally {
      controlBusy = false;
    }
  }

  async function resume(): Promise<void> {
    if (disposed || !canResumeVoice(view)) return;
    if (!host.native) {
      view = { ...view, phase: 'recording', error: null, limited: false };
      return;
    }
    if (controlBusy) return;
    controlBusy = true;
    try {
      const status = await waVoiceResume();
      if (!disposed) applyStatus(status);
    } catch {
      if (!disposed && view.phase === 'paused' && !view.limited) {
        view = { ...view, error: 'failed' };
      }
    } finally {
      controlBusy = false;
    }
  }

  function togglePause(): void {
    if (disposed) return;
    if (view.phase === 'recording') {
      void pause();
    } else if (canResumeVoice(view)) {
      void resume();
    }
  }

  function cancel(): void {
    if (disposed) return;
    revision += 1;
    stopDemoTimer();
    stopDemoSendTimer();
    sessionJid = null;
    recovered = false;
    backgroundSending = false;
    busyNotice = false;
    view = initialVoiceView();
    if (host.native) void waVoiceCancel().catch(() => {});
  }

  async function send(): Promise<void> {
    if (disposed || backgroundSending || view.phase === 'sending' || !canSendVoice(view)) {
      return;
    }
    const jid = chatJid;
    if (!jid) return;
    const reply = host.getReply(jid);
    const replyId = reply?.id ?? null;
    const clientId = crypto.randomUUID();
    const elapsedMs = view.elapsedMs;
    const pending = createPendingVoiceMessage({
      chatJid: jid,
      clientId,
      timestamp: Math.floor(Date.now() / 1000),
      durationMs: elapsedMs,
      replyTo: reply,
    });
    host.setMessages(upsertMessage(host.getMessages(jid), pending), jid);
    host.clearReply(jid);
    const rev = ++revision;
    sessionJid = null;
    recovered = false;
    busyNotice = false;
    view = reduceVoiceStatus(view, { state: 'sending', elapsed_ms: elapsedMs, level: 0 });
    if (!host.native) {
      stopDemoTimer();
      demoSendTimer = setTimeout(() => {
        demoSendTimer = undefined;
        if (disposed || rev !== revision) return;
        host.scheduleDemo(pending.id, jid);
        applyStatus({ state: 'idle', elapsed_ms: 0, level: 0 });
      }, DEMO_SEND_DELAY_MS);
      return;
    }
    try {
      const result = await waVoiceSend(clientId, replyId);
      if (disposed) return;
      // La nota es de su chat: se confirma en el panel que lo muestre, sea cual sea.
      host.setMessages(reconcileSent(host.getMessages(jid), clientId, result.message), jid);
      if (view.phase === 'sending' || backgroundSending) {
        applyStatus({ state: 'idle', elapsed_ms: 0, level: 0 });
      } else {
        backgroundSending = false;
        busyNotice = false;
      }
    } catch {
      if (disposed) return;
      host.setMessages(markVoiceFailed(host.getMessages(jid), clientId, jid, jid), jid);
      host.onSendError?.(jid);
      const sameChat = chatJid === jid;
      backgroundSending = false;
      busyNotice = false;
      if (sameChat) {
        if (view.phase === 'sending' || view.phase === 'idle') {
          view = { ...initialVoiceView(), error: 'failed' };
        }
      } else if (view.phase === 'sending') {
        view = initialVoiceView();
      }
    }
  }

  function dismissError(): void {
    if (disposed) return;
    if (!busyNotice && !(view.phase === 'idle' && view.error)) return;
    busyNotice = false;
    if (view.phase === 'idle' && view.error) view = { ...view, error: null };
  }

  function handleLock(event: Event): void {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) {
      if (!detachForBackground()) cancel();
      closeVoiceListener();
      return;
    }
    if (!host.native) return;
    void openVoiceListener();
    void refresh();
  }

  function attach(): () => void {
    if (disposed) return () => {};
    window.addEventListener('shell-lock-changed', handleLock);
    if (host.native && !isLocked()) {
      void openVoiceListener();
      void refresh();
    }
    return () => {
      if (disposed) return;
      if (!detachForBackground()) cancel();
      closeVoiceListener();
      window.removeEventListener('shell-lock-changed', handleLock);
      stopDemoTimer();
      stopDemoSendTimer();
      disposed = true;
    };
  }

  function onChatChange(nextJid: string | null): void {
    if (disposed || nextJid === chatJid) return;
    const previous = chatJid;
    chatJid = nextJid;
    if (previous === null && nextJid !== null && recovered && view.phase !== 'idle') {
      recovered = false;
      sessionJid = nextJid;
      closeVoiceListener();
      if (host.native && !isLocked()) void openVoiceListener();
      return;
    }
    if (detachForBackground()) return;
    cancel();
    closeVoiceListener();
    if (host.native && !isLocked()) void openVoiceListener();
  }

  return {
    get view() { return view; },
    get active() { return view.phase !== 'idle'; },
    get busy() { return view.phase === 'sending' || view.phase === 'starting'; },
    get canSend() { return canSendVoice(view); },
    get canResume() { return canResumeVoice(view); },
    get canDismissError() {
      return busyNotice || (view.phase === 'idle' && view.error !== null);
    },
    get announcement() { return voiceStatusAnnouncement(view); },
    get errorMessage() {
      return busyNotice ? VOICE_SENDING_BUSY_TEXT : voiceErrorText(view.error, host.platform);
    },
    attach,
    start,
    pause,
    resume,
    togglePause,
    cancel,
    send,
    dismissError,
    onChatChange,
  };
}

export type VoiceRecorderController = ReturnType<typeof createVoiceRecorder>;
