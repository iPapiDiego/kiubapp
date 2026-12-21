import type { WaStateEvent } from '../types/wa';

export type HistoryStatus = NonNullable<WaStateEvent['history']>;

export const HISTORY_NOTICE_TEXT =
  'Faltan chats anteriores. Vuelve a vincular este dispositivo para traer el historial completo.';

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
}

export function normalizeHistoryStatus(value: unknown): HistoryStatus | null {
  return value === 'complete' || value === 'partial' || value === 'missing' ? value : null;
}

/** El aviso solo aparece tras cargar chats y sin una sincronización en curso. */
export function shouldShowHistoryNotice(input: HistoryNoticeInput): boolean {
  if (!input.connected || !input.loaded || input.dismissed) return false;
  if (input.history !== 'partial' && input.history !== 'missing') return false;
  const syncing = input.syncPercent !== null && input.syncPercent < 100;
  return !syncing;
}

/** Un vínculo nuevo (desvinculado/emparejando) olvida el descarte anterior. */
export function shouldResetDismissalOnState(state: string | undefined): boolean {
  return state === 'unpaired' || state === 'pairing' || state === 'logged_out';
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
