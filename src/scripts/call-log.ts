import type { Chat, ChatLast, Message, WaCall } from '../types/wa';

type CallSummary = Pick<WaCall, 'direction' | 'kind' | 'duration_s'>;

/** «Llamada perdida», «Videollamada saliente · 5 min»… */
export function callLabel(call: CallSummary): string {
  const noun = call.kind === 'video' ? 'Videollamada' : 'Llamada';
  if (call.direction === 'missed') return `${noun} perdida`;
  const way = call.direction === 'out' ? 'saliente' : 'entrante';
  const seconds = call.duration_s ?? 0;
  const length = seconds > 0 ? ` · ${Math.max(1, Math.round(seconds / 60))} min` : '';
  return `${noun} ${way}${length}`;
}

/** Lo último que pasó en el chat, para la vista previa y el orden de la lista. */
export function lastActivity(chat: Pick<Chat, 'last' | 'call'>): ChatLast | null {
  const { call, last } = chat;
  if (!call || (last && last.timestamp > call.timestamp)) return last;
  return { preview: callLabel(call), from_me: false, timestamp: call.timestamp, status: null };
}

export interface CallWindow {
  loading: boolean;
  failed: boolean;
  /** Quedan mensajes anteriores por cargar. */
  hasMore: boolean;
  /** Se muestra un tramo antiguo tras saltar a un mensaje. */
  historical: boolean;
}

/** Llamadas que caen dentro del tramo de mensajes cargado, para no descolocarlas. */
export function callsInWindow(
  calls: readonly WaCall[],
  messages: readonly Message[],
  view: CallWindow,
): WaCall[] {
  if (view.loading || view.failed) return [];
  const from = view.hasMore ? messages[0]?.timestamp ?? -Infinity : -Infinity;
  const to = view.historical ? messages.at(-1)?.timestamp ?? Infinity : Infinity;
  return calls.filter((call) => call.timestamp >= from && call.timestamp <= to);
}

/** Texto de un fallo al abrir la app oficial; Rust envía `official_app_missing`. */
export function officialCallError(error: unknown): string {
  return error === 'official_app_missing'
    ? 'WhatsApp oficial no está instalado en este equipo. Contesta en tu teléfono.'
    : 'No se pudo abrir WhatsApp oficial.';
}
