import type { AppPlatform } from '../types';
import type { Message } from '../types/wa';
import type { VoiceError, VoiceState, VoiceStatus } from '../types/voice';
import {
  applyStatusEvent, messageIdForClient, messagePreview,
} from './conversation-logic';

export const VOICE_MAX_MS = 15 * 60 * 1000;
export const VOICE_WAVE_BARS = 24;
export const VOICE_MAX_HEIGHT = 22;
export const VOICE_MIN_HEIGHT = 2;
export const VOICE_SENDING_BUSY_TEXT =
  'Se está enviando otra nota de voz. Espera un momento.';

export type VoicePhase = 'idle' | 'starting' | 'recording' | 'paused' | 'sending';

export interface VoiceView {
  phase: VoicePhase;
  elapsedMs: number;
  levels: number[];
  error: VoiceError | null;
  limited: boolean;
}

const VOICE_STATES: readonly VoiceState[] = ['idle', 'recording', 'paused', 'sending'];
const VOICE_ERRORS: readonly VoiceError[] = ['mic_denied', 'mic_missing', 'limit', 'failed'];

export function isVoiceState(value: unknown): value is VoiceState {
  return typeof value === 'string' && (VOICE_STATES as readonly string[]).includes(value);
}

export function isVoiceError(value: unknown): value is VoiceError {
  return typeof value === 'string' && (VOICE_ERRORS as readonly string[]).includes(value);
}

export function initialVoiceView(): VoiceView {
  return { phase: 'idle', elapsedMs: 0, levels: [], error: null, limited: false };
}

export function beginVoiceStart(): VoiceView {
  return { phase: 'starting', elapsedMs: 0, levels: [], error: null, limited: false };
}

function nonNegative(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.floor(number);
}

export function clampVoiceLevel(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, Math.round(number)));
}

/** Conserva solo los últimos niveles (0–100) de la onda. */
export function pushVoiceLevel(
  levels: readonly number[],
  level: number,
  cap = VOICE_WAVE_BARS,
): number[] {
  const size = Math.max(1, Math.floor(cap));
  const next = [...levels, clampVoiceLevel(level)];
  return next.length > size ? next.slice(next.length - size) : next;
}

/** Alturas en píxeles alineadas a la derecha; los huecos quedan al mínimo. */
export function waveHeights(
  levels: readonly number[],
  bars = VOICE_WAVE_BARS,
  maxHeight = VOICE_MAX_HEIGHT,
): number[] {
  const count = Math.max(1, Math.floor(bars));
  const recent = levels.slice(-count);
  const heights = new Array<number>(count).fill(VOICE_MIN_HEIGHT);
  const offset = count - recent.length;
  for (let index = 0; index < recent.length; index += 1) {
    const level = clampVoiceLevel(recent[index]);
    heights[offset + index] = Math.max(
      VOICE_MIN_HEIGHT,
      Math.round((level / 100) * maxHeight),
    );
  }
  return heights;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatVoiceTime(elapsedMs: number): string {
  const total = Math.floor(nonNegative(elapsedMs) / 1000);
  return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
}

/** Nivel determinista para el modo demo fuera de Tauri. */
export function demoVoiceLevel(step: number): number {
  const n = Number.isFinite(step) ? step : 0;
  const wave = 0.55 + 0.3 * Math.sin(n * 0.55) + 0.15 * Math.sin(n * 1.37 + 1.2);
  const noise = Math.abs(Math.sin(n * 12.9898 + 4.1) * 43758.5453) % 1;
  return clampVoiceLevel(Math.round((wave * 0.78 + noise * 0.22) * 100));
}

export function canStartVoice(view: VoiceView): boolean {
  return view.phase === 'idle';
}

export function canSendVoice(view: VoiceView): boolean {
  return view.phase === 'recording' || view.phase === 'paused';
}

export function canPauseVoice(view: VoiceView): boolean {
  return view.phase === 'recording';
}

export function canResumeVoice(view: VoiceView): boolean {
  return view.phase === 'paused' && !view.limited;
}

export function reduceVoiceStatus(view: VoiceView, status: VoiceStatus): VoiceView {
  if (!status || typeof status !== 'object' || !isVoiceState(status.state)) return view;
  const elapsedMs = Math.min(VOICE_MAX_MS, nonNegative(status.elapsed_ms));
  if (status.state === 'idle') {
    return {
      phase: 'idle',
      elapsedMs: 0,
      levels: [],
      error: isVoiceError(status.error) ? status.error : null,
      limited: false,
    };
  }
  if (status.state === 'recording') {
    return {
      phase: 'recording',
      elapsedMs,
      levels: pushVoiceLevel(view.levels, status.level),
      error: null,
      limited: false,
    };
  }
  if (status.state === 'paused') {
    const error = isVoiceError(status.error) ? status.error : null;
    return {
      phase: 'paused',
      elapsedMs,
      levels: view.levels,
      error,
      limited: error === 'limit',
    };
  }
  return {
    phase: 'sending',
    elapsedMs: elapsedMs > 0 ? elapsedMs : Math.min(VOICE_MAX_MS, view.elapsedMs),
    levels: view.levels,
    error: null,
    limited: view.limited,
  };
}

export function voiceErrorText(
  error: VoiceError | null | undefined,
  platform: AppPlatform,
): string {
  if (!error) return '';
  if (error === 'mic_denied') {
    if (platform === 'macos') {
      return 'Permite el micrófono en Ajustes del Sistema > Privacidad y seguridad > Micrófono';
    }
    if (platform === 'linux') {
      return 'Permite el micrófono en los ajustes de privacidad o sonido de tu sistema';
    }
    return 'Permite el acceso al micrófono en los ajustes de privacidad del sistema';
  }
  if (error === 'mic_missing') {
    return 'No se encontró ningún micrófono. Conecta uno e inténtalo de nuevo.';
  }
  if (error === 'limit') {
    return 'Llegaste a 15 minutos: envía o descarta la nota';
  }
  return 'No se pudo completar la nota de voz. Inténtalo de nuevo.';
}

/** Texto de aria-live: depende solo del estado, nunca del segundo transcurrido. */
export function voiceStatusAnnouncement(view: VoiceView): string {
  if (view.phase === 'recording') return 'Grabando nota de voz';
  if (view.phase === 'paused') {
    return view.limited
      ? 'Llegaste a 15 minutos: envía o descarta la nota'
      : 'Grabación pausada';
  }
  if (view.phase === 'sending') return 'Enviando nota de voz';
  return '';
}

export interface VoiceBackgroundState {
  view: VoiceView;
  background: boolean;
  busyNotice: boolean;
}

/** Indica si hay un envío en curso, visible en la barra o en segundo plano. */
export function isVoiceSending(view: VoiceView, background: boolean): boolean {
  return view.phase === 'sending' || background;
}

/** Limpia la vista local de un envío sin tocar el envío nativo en curso. */
export function detachVoiceToBackground(
  view: VoiceView,
  background: boolean,
): VoiceBackgroundState | null {
  if (!isVoiceSending(view, background)) return null;
  return {
    view: initialVoiceView(),
    background: true,
    busyNotice: false,
  };
}

/** Decide si se puede iniciar otra grabación o si hay un envío en segundo plano. */
export function voiceStartDecision(
  view: VoiceView,
  background: boolean,
  starting: boolean,
): 'start' | 'busy' | 'ignore' {
  if (starting) return 'ignore';
  if (background && view.phase === 'idle') return 'busy';
  return canStartVoice(view) && !background ? 'start' : 'ignore';
}

/** Aplica un estado del grabador manteniendo oculto un envío en segundo plano. */
export function applyVoiceStatus(
  view: VoiceView,
  background: boolean,
  busyNotice: boolean,
  status: VoiceStatus,
): VoiceBackgroundState {
  if (!status || typeof status !== 'object' || !isVoiceState(status.state)) {
    return { view, background, busyNotice };
  }
  if (status.state === 'sending') {
    if (view.phase === 'sending') {
      return { view: reduceVoiceStatus(view, status), background: false, busyNotice: false };
    }
    if (view.phase === 'idle') {
      return { view, background: true, busyNotice };
    }
    return { view, background, busyNotice };
  }
  return {
    view: reduceVoiceStatus(view, status),
    background: false,
    busyNotice: false,
  };
}

/** Marca como fallida la nota optimista solo si el chat activo es su destino. */
export function markVoiceFailed(
  messages: readonly Message[],
  clientId: string,
  chatJid: string | null,
  targetJid: string,
): Message[] {
  if (chatJid !== targetJid) return [...messages];
  return applyStatusEvent(messages, {
    ids: [messageIdForClient(clientId)],
    status: 'failed',
  });
}

export interface PendingVoiceInput {
  chatJid: string;
  clientId: string;
  timestamp: number;
  durationMs: number;
  replyTo?: Message | null;
}

/** Burbuja optimista pending para la nota de voz antes de la respuesta del sidecar. */
export function createPendingVoiceMessage(input: PendingVoiceInput): Message {
  const durationSeconds = Math.max(1, Math.ceil(nonNegative(input.durationMs) / 1000));
  const reply = input.replyTo ?? null;
  return {
    id: messageIdForClient(input.clientId),
    chat_jid: input.chatJid,
    sender_jid: '',
    sender_name: 'Tú',
    from_me: true,
    timestamp: input.timestamp,
    kind: 'voice',
    text: null,
    caption: null,
    media: {
      mime: 'audio/ogg; codecs=opus',
      size: 0,
      duration_s: durationSeconds,
      file_name: '',
      has_thumb: false,
    },
    quoted: reply
      ? {
          id: reply.id,
          sender_name: reply.from_me ? 'Tú' : reply.sender_name,
          preview: messagePreview(reply),
        }
      : null,
    reactions: [],
    status: 'pending',
    edited: false,
    starred: false,
  };
}
