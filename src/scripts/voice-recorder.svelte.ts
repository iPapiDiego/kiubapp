import type { UnlistenFn } from '@tauri-apps/api/event';
import {
  listenVoice, waVoiceCancel, waVoicePause, waVoiceResume, waVoiceSend, waVoiceStart,
  waVoiceStatus,
} from '../lib/tauri/voice';
import type { AppPlatform } from '../types';
import type { Message } from '../types/wa';
import type { VoiceStatus } from '../types/voice';
import {
  applyStatusEvent, messageIdForClient, reconcileSent, upsertMessage,
} from './conversation-logic';
import {
  beginVoiceStart, canPauseVoice, canResumeVoice, canSendVoice, canStartVoice,
  createPendingVoiceMessage, demoVoiceLevel, initialVoiceView, isVoiceError, reduceVoiceStatus,
  VOICE_MAX_MS, voiceErrorText, voiceStatusAnnouncement, type VoiceView,
} from './voice-logic';

export interface VoiceRecorderHost {
  native: boolean;
  platform: AppPlatform;
  getMessages: () => Message[];
  setMessages: (messages: Message[]) => void;
  getReply: () => Message | null;
  clearReply: () => void;
  scheduleDemo: (id: string, jid: string) => void;
}

const DEMO_TICK_MS = 100;
const DEMO_SEND_DELAY_MS = 450;

/** Único grabador de notas de voz: estado, teclado, envío optimista y ciclo de vida. */
export function createVoiceRecorder(host: VoiceRecorderHost) {
  let view = $state<VoiceView>(initialVoiceView());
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
    view = reduceVoiceStatus(view, status);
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
      && view.phase === 'idle' && view.error === 'failed'
    ) {
      return;
    }
    applyStatus(status);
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
      recovered = view.phase !== 'idle' && sessionJid === null;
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
    if (disposed || starting || !canStartVoice(view) || isLocked()) return;
    const jid = chatJid;
    if (!jid) return;
    starting = true;
    const rev = ++revision;
    sessionJid = jid;
    recovered = false;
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
    view = initialVoiceView();
    if (host.native) void waVoiceCancel().catch(() => {});
  }

  async function send(): Promise<void> {
    if (disposed || view.phase === 'sending' || !canSendVoice(view)) return;
    const jid = chatJid;
    if (!jid) return;
    const reply = host.getReply();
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
    host.setMessages(upsertMessage(host.getMessages(), pending));
    host.clearReply();
    const rev = ++revision;
    sessionJid = null;
    recovered = false;
    view = reduceVoiceStatus(view, { state: 'sending', elapsed_ms: elapsedMs, level: 0 });
    if (!host.native) {
      stopDemoTimer();
      demoSendTimer = setTimeout(() => {
        demoSendTimer = undefined;
        if (disposed || rev !== revision || chatJid !== jid) return;
        host.scheduleDemo(pending.id, jid);
        applyStatus({ state: 'idle', elapsed_ms: 0, level: 0 });
      }, DEMO_SEND_DELAY_MS);
      return;
    }
    try {
      const result = await waVoiceSend(clientId, replyId);
      if (disposed || rev !== revision || chatJid !== jid) return;
      host.setMessages(reconcileSent(host.getMessages(), clientId, result.message));
      if (view.phase === 'sending') applyStatus({ state: 'idle', elapsed_ms: 0, level: 0 });
    } catch {
      if (disposed || rev !== revision || chatJid !== jid) return;
      host.setMessages(applyStatusEvent(host.getMessages(), {
        ids: [messageIdForClient(clientId)],
        status: 'failed',
      }));
      view = { ...initialVoiceView(), error: 'failed' };
    }
  }

  function dismissError(): void {
    if (disposed || view.phase !== 'idle' || !view.error) return;
    view = { ...view, error: null };
  }

  function handleLock(event: Event): void {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) {
      cancel();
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
      cancel();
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
    get canDismissError() { return view.phase === 'idle' && view.error !== null; },
    get announcement() { return voiceStatusAnnouncement(view); },
    get errorMessage() { return voiceErrorText(view.error, host.platform); },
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
