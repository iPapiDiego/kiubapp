import type { WaStateEvent } from '../types/wa';

export type HistoryStatus = NonNullable<WaStateEvent['history']>;

export const HISTORY_NOTICE_TEXT =
  'Faltan chats anteriores. Vuelve a vincular este dispositivo para traer el historial completo.';

/** Texto del aviso y de la confirmación antes de volver a vincular. */
export const HISTORY_BANNER_TEXT =
  'Faltan chats anteriores. Prueba primero «Buscar más»: pide al teléfono mensajes antiguos de tus chats recientes y no borra nada. Como último recurso puedes volver a vincular, que borra lo guardado en este equipo.';
export const HISTORY_RELINK_WARNING_TEXT =
  'Último recurso: borra lo guardado en este equipo (chats, mensajes y archivos descargados).';
export const HISTORY_RELINK_CONFIRM_TEXT =
  'Se cierra la sesión en este equipo y se vuelve a pedir el QR. En el teléfono no se borra nada.';

/** Clave de localStorage para recordar «Ahora no» durante el vínculo actual. */
export const HISTORY_DISMISSED_KEY = 'history-notice-dismissed';

export interface NoticeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface HistoryNoticeInput {
  history: HistoryStatus | null;
  connected: boolean;
  loaded: boolean;
  syncPercent: number | null;
  dismissed: boolean;
  /** El sidecar permite ofrecer volver a vincular (30 min conectada sin bloques). */
  offer?: boolean;
}

/** Mientras el historial pueda seguir llegando, el estado se presenta como carga. */
export function historyProgressFromStatus(status: {
  history_waiting?: boolean;
  history_chats?: number;
  history_percent?: number;
}): { phase: 'syncing'; percent: number; chats: number } | null {
  if (status.history_waiting !== true) return null;
  return { phase: 'syncing', percent: status.history_percent ?? 0, chats: status.history_chats ?? 0 };
}

export function normalizeHistoryStatus(value: unknown): HistoryStatus | null {
  return value === 'complete' || value === 'partial' || value === 'missing' ? value : null;
}

/** El aviso solo aparece tras cargar chats y sin una sincronización en curso. */
export function shouldShowHistoryNotice(input: HistoryNoticeInput): boolean {
  if (!input.connected || !input.loaded || input.dismissed) return false;
  if (input.offer === false) return false;
  if (input.history !== 'partial' && input.history !== 'missing') return false;
  const syncing = input.syncPercent !== null && input.syncPercent < 100;
  return !syncing;
}

/** Un vínculo nuevo (desvinculado/emparejando) olvida el descarte anterior. */
export function shouldResetDismissalOnState(state: string | undefined): boolean {
  return state === 'unpaired' || state === 'pairing' || state === 'logged_out';
}

export interface SyncProgressState {
  percent: number | null;
  phase: 'syncing' | 'stalled' | 'complete' | null;
  chats: number;
  stalledDismissed: boolean;
}

/** Normaliza el avance: el porcentaje nunca retrocede y solo las fases iniciales lo actualizan. */
export function applySyncProgressEvent(
  state: SyncProgressState,
  event: { percent?: unknown; phase?: unknown; chats?: unknown },
): SyncProgressState {
  const raw = Number(event?.percent);
  if (!Number.isFinite(raw)) return state;
  const percent = Math.min(100, Math.max(0, raw));
  const phase: SyncProgressState['phase'] =
    event.phase === 'syncing' || event.phase === 'stalled' || event.phase === 'complete'
      ? event.phase
      : percent >= 100 ? 'complete' : 'syncing';
  const chatsRaw = Number(event.chats);
  const chats = Number.isFinite(chatsRaw) && event.chats !== undefined && event.chats !== null
    ? Math.max(0, Math.floor(chatsRaw))
    : state.chats;
  return {
    phase,
    chats,
    percent: phase === 'complete' ? 100 : Math.max(state.percent ?? 0, percent),
    stalledDismissed: phase === 'syncing' ? false : state.stalledDismissed,
  };
}

function defaultStorage(): NoticeStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readHistoryDismissed(storage: NoticeStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(HISTORY_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeHistoryDismissed(
  value: boolean,
  storage: NoticeStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    if (value) storage.setItem(HISTORY_DISMISSED_KEY, '1');
    else storage.removeItem(HISTORY_DISMISSED_KEY);
  } catch {
    // Sin almacenamiento local el aviso simplemente vuelve a mostrarse al recargar.
  }
}
