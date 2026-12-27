/**
 * Voz entre dos paneles (3e-4): una sola grabadora compartida y una vista por
 * panel. La grabación pertenece al chat donde empezó; el otro panel no la ve,
 * no la envía ni la cancela. El chat es la identidad, no el lado: al
 * intercambiar paneles la grabación sigue con su chat.
 */
import type { AppPlatform } from '../types';
import type { Message } from '../types/wa';
import type { VoiceView } from './voice-logic';
import { initialVoiceView, voiceErrorText } from './voice-logic';
import { createVoiceRecorder, type VoiceRecorderController } from './voice-recorder.svelte';

const OTHER_PANEL_RECORDING = 'Ya hay una nota de voz grabándose en el otro chat. Termínala o descártala antes de grabar aquí.';
const IDLE_VIEW: VoiceView = initialVoiceView();

export interface PanelVoiceNotice {
  getNotice: () => string;
  setNotice: (value: string) => void;
}

export interface PanelVoiceOptions {
  notice?: PanelVoiceNotice;
  /** Indica si otro panel tiene abierto un chat; al cambiar de lado no cancela. */
  isOpenElsewhere?: (jid: string) => boolean;
  /** Chat de una grabación recuperada al recargar, solo si este panel es el único. */
  recoveredOwner?: () => string | null;
}

interface RecorderOwnerState {
  /** Chat dueño de la grabación o del último aviso de la grabadora. */
  owner: string | null;
}

const ownerStates = new WeakMap<VoiceRecorderController, RecorderOwnerState>();

function stateOf(voice: VoiceRecorderController): RecorderOwnerState {
  let state = ownerStates.get(voice);
  if (!state) {
    state = { owner: null };
    ownerStates.set(voice, state);
  }
  return state;
}

function recoveredOwnerForHub(hub: VoiceHub): string | null {
  if (hub.recoveryBlocked || hub.bindings.size !== 1) return null;
  for (const only of hub.bindings.values()) return only.chatJid();
  return null;
}

/** Chat de la grabación activa (solo mientras se graba o se pausa). */
export function recordingVoiceChatJid(): string | null {
  const hub = activeHub;
  if (!hub) return null;
  const phase = hub.raw.view.phase;
  if (phase !== 'starting' && phase !== 'recording' && phase !== 'paused') return null;
  return stateOf(hub.raw).owner ?? recoveredOwnerForHub(hub);
}

/**
 * Vista de la grabadora para un panel: `getJid` es el chat actual del panel y
 * `onChatChange` se llama cuando ese chat cambia (como el efecto de hoy).
 * Todos los getters son puros: leer no cambia quién es dueño de la grabación.
 */
export function voiceForPanel(
  voice: VoiceRecorderController,
  getJid: () => string | null,
  options: PanelVoiceOptions = {},
): VoiceRecorderController {
  const state = stateOf(voice);
  let internalNotice = '';
  const readNotice = (): string => (options.notice ? options.notice.getNotice() : internalNotice);
  const setNotice = (value: string): void => {
    if (options.notice) options.notice.setNotice(value);
    else internalNotice = value;
  };
  let lastJid: string | null = getJid();
  let conflict = '';

  const currentJid = (): string | null => getJid() ?? lastJid;
  const ownerJid = (): string | null => {
    if (state.owner !== null) return state.owner;
    if (!voice.active) return null;
    return options.recoveredOwner?.() ?? null;
  };
  const isOwner = (): boolean => {
    const jid = currentJid();
    return jid !== null && ownerJid() === jid;
  };
  const clearConflict = (): void => {
    if (!conflict) return;
    conflict = '';
    setNotice('');
  };
  const clearNotices = (): void => {
    const hadNotice = Boolean(conflict || readNotice());
    conflict = '';
    if (hadNotice) setNotice('');
  };
  const applyConflict = (value: string): void => {
    conflict = value;
    setNotice(value);
  };

  function forwardChatChange(next: string | null): void {
    voice.onChatChange(next);
    if (!voice.active && !voice.errorMessage && !voice.canDismissError) state.owner = null;
  }

  function onChatChange(next: string | null): void {
    const previous = lastJid;
    lastJid = next;
    if (previous === next) return;
    const jid = next === null ? null : (getJid() ?? next);
    clearNotices();
    const owner = ownerJid();
    if (owner !== null) {
      if (previous === owner) {
        if (jid === owner) return;
        // El chat sigue abierto en el otro panel: es un intercambio de lados.
        if (jid !== null && options.isOpenElsewhere?.(owner)) return;
        forwardChatChange(next);
        return;
      }
      if (jid === owner) {
        // El chat dueño llegó a este panel (intercambio o montaje con recuperación).
        if (next !== null) voice.onChatChange(next);
        return;
      }
      return;
    }
    // Grabación recuperada sin dueño (dos paneles): no se atribuye ni se cancela.
    if (voice.active) return;
    // Sin grabación en curso: como hoy, la grabadora sigue al chat del panel.
    forwardChatChange(next);
  }

  async function start(): Promise<void> {
    const jid = currentJid();
    if (!jid) return;
    if (voice.active) {
      if (ownerJid() !== jid) {
        applyConflict(OTHER_PANEL_RECORDING);
        return;
      }
      return;
    }
    clearNotices();
    state.owner = jid;
    // La grabadora nativa fija el chat al empezar: asegura que sea el de este panel.
    voice.onChatChange(jid);
    try {
      await voice.start();
    } finally {
      if (!voice.active && !voice.errorMessage && !voice.canDismissError && state.owner === jid) {
        state.owner = null;
      }
    }
  }

  function cancel(): void {
    const jid = currentJid();
    if (!jid || ownerJid() !== jid) return;
    clearNotices();
    voice.cancel();
    if (!voice.active && !voice.errorMessage && !voice.canDismissError && state.owner === jid) {
      state.owner = null;
    }
  }

  async function send(): Promise<void> {
    const jid = currentJid();
    if (!jid || ownerJid() !== jid) return;
    clearNotices();
    await voice.send();
  }

  return {
    get view() {
      return isOwner() ? voice.view : IDLE_VIEW;
    },
    get active() {
      return isOwner() && voice.active;
    },
    get busy() {
      return isOwner() && voice.busy;
    },
    get canSend() {
      return isOwner() && voice.canSend;
    },
    get canResume() {
      return isOwner() && voice.canResume;
    },
    get canDismissError() {
      if (conflict || readNotice()) return true;
      return isOwner() && voice.canDismissError;
    },
    get announcement() {
      return isOwner() ? voice.announcement : '';
    },
    get errorMessage() {
      const notice = conflict || readNotice();
      if (notice) return notice;
      return isOwner() ? voice.errorMessage : '';
    },
    attach: () => voice.attach(),
    start,
    pause: () => (isOwner() ? voice.pause() : Promise.resolve()),
    resume: () => (isOwner() ? voice.resume() : Promise.resolve()),
    togglePause: () => { if (isOwner()) voice.togglePause(); },
    cancel,
    send,
    dismissError() {
      const hadNotice = Boolean(conflict || readNotice());
      clearNotices();
      if (isOwner()) voice.dismissError();
      else if (!hadNotice) return;
    },
    onChatChange,
  };
}

export interface PanelVoiceBinding {
  native: boolean;
  platform: AppPlatform;
  chatJid: () => string | null;
  getMessages: () => Message[];
  setMessages: (messages: Message[]) => void;
  getReply: () => Message | null;
  clearReply: () => void;
  scheduleDemo: (id: string, jid: string) => void;
  notice?: PanelVoiceNotice;
}

interface HubBinding extends PanelVoiceBinding {
  key: object;
  voice: VoiceRecorderController;
}

interface VoiceHub {
  raw: VoiceRecorderController;
  bindings: Map<object, HubBinding>;
  refs: number;
  stopAttach: (() => void) | null;
  /** La recuperación con dos paneles no se atribuye después a uno solo. */
  recoveryBlocked: boolean;
}

let activeHub: VoiceHub | null = null;

function bindingShowing(hub: VoiceHub, jid: string | null): HubBinding | null {
  if (!jid) return null;
  for (const binding of hub.bindings.values()) {
    if (binding.chatJid() === jid) return binding;
  }
  return null;
}

function createHub(native: boolean, platform: AppPlatform): VoiceHub {
  let hub: VoiceHub | null = null;
  const ownerFallback = (): HubBinding | null => {
    if (!hub) return null;
    const owner = stateOf(hub.raw).owner ?? recoveredOwnerForHub(hub);
    if (owner) {
      const found = bindingShowing(hub, owner);
      if (found) return found;
    }
    for (const binding of hub.bindings.values()) return binding;
    return null;
  };
  const targetFor = (jid?: string | null): HubBinding | null => {
    if (!hub) return null;
    if (jid !== undefined && jid !== null) return bindingShowing(hub, jid);
    return ownerFallback();
  };
  const raw = createVoiceRecorder({
    native,
    platform,
    getMessages: (jid) => targetFor(jid)?.getMessages() ?? [],
    setMessages: (messages, jid) => { targetFor(jid)?.setMessages(messages); },
    getReply: (jid) => targetFor(jid)?.getReply() ?? null,
    clearReply: (jid) => { targetFor(jid)?.clearReply(); },
    scheduleDemo: (id, jid) => { targetFor(jid)?.scheduleDemo(id, jid); },
    onSendError: (jid) => {
      const target = targetFor(jid);
      if (!target) return;
      target.notice?.setNotice(voiceErrorText('failed', target.platform));
    },
  });
  hub = { raw, bindings: new Map(), refs: 0, stopAttach: null, recoveryBlocked: false };
  return hub;
}

/**
 * Obtiene la vista de voz compartida de un panel. La primera adquisición crea
 * la única grabadora; la última liberación la apaga como hasta hoy.
 */
export function acquirePanelVoice(binding: PanelVoiceBinding): {
  voice: VoiceRecorderController;
  attach: () => () => void;
} {
  const hub = activeHub ?? (activeHub = createHub(binding.native, binding.platform));
  const key = {};
  if (hub.bindings.size > 0 && hub.raw.active && stateOf(hub.raw).owner === null) {
    hub.recoveryBlocked = true;
  }
  const entry: HubBinding = { ...binding, key, voice: null as unknown as VoiceRecorderController };
  const voice = voiceForPanel(hub.raw, binding.chatJid, {
    notice: binding.notice,
    recoveredOwner: () => recoveredOwnerForHub(hub),
    isOpenElsewhere: (jid) => {
      for (const other of hub.bindings.values()) {
        if (other.key !== key && other.chatJid() === jid) return true;
      }
      return false;
    },
  });
  entry.voice = voice;
  hub.bindings.set(key, entry);
  let attached = false;
  let stopped = false;
  return {
    voice,
    attach() {
      if (stopped) return () => {};
      if (!attached) {
        attached = true;
        hub.refs += 1;
        if (hub.refs === 1) hub.stopAttach = hub.raw.attach();
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (activeHub !== hub) return;
        const remaining = hub.refs - 1;
        hub.refs = remaining;
        if (remaining > 0 && hub.bindings.has(key)) {
          if (hub.bindings.size > 1 && hub.raw.active && stateOf(hub.raw).owner === null) {
            hub.recoveryBlocked = true;
          }
          // Cerrar este panel no puede tocar la grabación del otro; si era el
          // dueño de este chat, cerrarlo sí la cancela (como cambiar de chat).
          entry.voice.onChatChange(null);
        }
        hub.bindings.delete(key);
        if (remaining <= 0) {
          const stop = hub.stopAttach;
          hub.stopAttach = null;
          activeHub = null;
          stop?.();
        }
      };
    },
  };
}
