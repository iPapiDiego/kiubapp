import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../lib/platform';
import { canShowData, shellReady as shellDataReady } from './data-state';

export type AccountChange =
  | { type: 'reset'; generation: number }
  | { type: 'reload'; reason: 'connected' | 'history'; generation: number };

export interface AccountTracker {
  state: string | null;
  history: string | null;
  historyFinished: boolean;
}

export interface AccountTrackerInput {
  state?: unknown;
  history?: unknown;
  syncPercent?: unknown;
}

export interface AccountTrackerStep {
  tracker: AccountTracker;
  reset: boolean;
  reconnect: boolean;
  historyDone: boolean;
}

const RESET_STATES = new Set(['logged_out', 'unpaired']);
const HISTORY_VALUES = ['complete', 'partial', 'missing'];

/** Indica si el estado de WhatsApp invalida los datos de la cuenta anterior. */
export function isAccountResetState(state: unknown): boolean {
  return typeof state === 'string' && RESET_STATES.has(state);
}

function historyValue(value: unknown): string | null {
  return typeof value === 'string' && HISTORY_VALUES.includes(value) ? value : null;
}

/** Calcula la transición de cuenta sin tocar el DOM para poder probarla aislada. */
export function stepAccountTracker(
  tracker: AccountTracker,
  input: AccountTrackerInput,
): AccountTrackerStep {
  const next: AccountTracker = { ...tracker };
  if (typeof input.state === 'string' && input.state.length > 0) {
    const state = input.state;
    const previous = tracker.state;
    next.state = state;
    if (!canShowData(state)) {
      if (previous === state) {
        return { tracker: next, reset: false, reconnect: false, historyDone: false };
      }
      next.history = null;
      next.historyFinished = false;
      return { tracker: next, reset: true, reconnect: false, historyDone: false };
    }
    const report = historyValue(input.history);
    let reconnect = false;
    let historyDone = false;
    if (state === 'connected') {
      if (previous !== 'connected') {
        reconnect = true;
        next.historyFinished = false;
      }
      if (report) next.history = report;
      if (report === 'complete') {
        if (!reconnect && !next.historyFinished) historyDone = true;
        next.historyFinished = true;
      } else if (report) {
        next.historyFinished = false;
      }
    } else {
      next.history = report;
      next.historyFinished = false;
    }
    return { tracker: next, reset: false, reconnect, historyDone };
  }
  if (input.syncPercent !== undefined && input.syncPercent !== null) {
    const percent = Number(input.syncPercent);
    if (Number.isFinite(percent)) {
      if (percent >= 100) {
        const historyDone = !next.historyFinished;
        next.historyFinished = true;
        return { tracker: next, reset: false, reconnect: false, historyDone };
      }
      next.historyFinished = false;
    }
  }
  return { tracker: next, reset: false, reconnect: false, historyDone: false };
}

/** Revoca solo URLs de objeto locales; ignora data: y rutas nativas. */
export function revokeObjectUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

let generation = 1;
let tracker: AccountTracker = { state: null, history: null, historyFinished: false };
let ready = false;
const listeners = new Set<(change: AccountChange) => void>();
let detachGlobal: (() => void) | null = null;

/** Generación de la cuenta actual; cambia al entrar en logged_out o unpaired. */
export function accountGeneration(): number {
  return generation;
}

function shellReady(): boolean {
  if (typeof document === 'undefined') return false;
  if (!isTauriRuntime()) return true;
  const data = document.documentElement.dataset;
  return shellDataReady(data.locked, data.waState);
}

function notify(change: AccountChange): void {
  for (const listener of [...listeners]) listener(change);
}

function applyStep(step: AccountTrackerStep): void {
  tracker = step.tracker;
  if (step.reset) {
    generation += 1;
    ready = shellReady();
    notify({ type: 'reset', generation });
    return;
  }
  const nextReady = shellReady();
  const becameReady = nextReady && !ready;
  ready = nextReady;
  if (step.reconnect) {
    if (nextReady) notify({ type: 'reload', reason: 'connected', generation });
    return;
  }
  if (step.historyDone) {
    if (nextReady) notify({ type: 'reload', reason: 'history', generation });
    return;
  }
  if (becameReady) notify({ type: 'reload', reason: 'connected', generation });
}

function attachGlobal(): void {
  if (typeof window === 'undefined') return;
  const state = document.documentElement?.dataset?.waState ?? null;
  tracker = { state, history: null, historyFinished: false };
  ready = shellReady();
  const onState = (event: Event): void => {
    const detail = (event as CustomEvent<{ state?: unknown; history?: unknown }>).detail;
    if (!detail || typeof detail.state !== 'string') return;
    applyStep(stepAccountTracker(tracker, { state: detail.state, history: detail.history }));
  };
  const onLock = (): void => {
    const nextReady = shellReady();
    if (nextReady && !ready) {
      ready = true;
      notify({ type: 'reload', reason: 'connected', generation });
      return;
    }
    ready = nextReady;
  };
  window.addEventListener('wa-state-change', onState);
  window.addEventListener('shell-lock-changed', onLock);
  let disposed = false;
  let unlistenSync: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    void listen<{ percent?: unknown }>('wa://sync-progress', ({ payload }) => {
      if (!payload) return;
      applyStep(stepAccountTracker(tracker, { syncPercent: payload.percent }));
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenSync = fn;
      })
      .catch(() => {});
  }
  detachGlobal = () => {
    disposed = true;
    window.removeEventListener('wa-state-change', onState);
    window.removeEventListener('shell-lock-changed', onLock);
    unlistenSync?.();
    unlistenSync = undefined;
  };
}

/** Suscribe a cambios de cuenta; comparte un único juego de listeners globales. */
export function onAccountChange(listener: (change: AccountChange) => void): () => void {
  if (typeof window !== 'undefined' && listeners.size === 0 && !detachGlobal) attachGlobal();
  listeners.add(listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    listeners.delete(listener);
    if (listeners.size === 0) {
      detachGlobal?.();
      detachGlobal = null;
      tracker = { state: null, history: null, historyFinished: false };
      ready = false;
    }
  };
}
