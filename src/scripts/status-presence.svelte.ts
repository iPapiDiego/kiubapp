import type { WaStatusGroup } from '../types/wa';
import { isTauriRuntime } from '../lib/platform';
import { accountGeneration, onAccountChange } from './account-reset';
import { shellReady } from './data-state';
import { loadStatuses, onStatusUpdate } from './f5-data';
import { retryUntil } from './retry';
import {
  expireStatusGroups, markStatusGroupViewed, nextStatusExpiryMs, statusToneFor,
  type StatusTone,
} from './status-presence-logic';

/**
 * Único almacén compartido de estados para la lista de chats, la cabecera y la
 * sección Estados. Carga una vez, se actualiza con `wa://status-update` y caduca
 * con un único temporizador al próximo vencimiento: nunca sondea ni pide por fila.
 */
let groups = $state<WaStatusGroup[]>([]);
let started = false;
let sequence = 0;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

function shellIsReady(): boolean {
  if (!isTauriRuntime()) return true;
  if (typeof document === 'undefined') return false;
  const data = document.documentElement.dataset;
  return shellReady(data.locked, data.waState);
}

function acceptsUpdates(): boolean {
  if (typeof document === 'undefined') return true;
  const state = document.documentElement.dataset.waState;
  return !state || state === 'connected';
}

function clearExpiryTimer(): void {
  if (expiryTimer !== undefined) clearTimeout(expiryTimer);
  expiryTimer = undefined;
}

function scheduleExpiry(): void {
  clearExpiryTimer();
  if (groups.length === 0) return;
  const nowMs = Date.now();
  const next = nextStatusExpiryMs(groups, nowMs);
  if (next === null) return;
  expiryTimer = setTimeout(() => {
    expiryTimer = undefined;
    const reached = Math.max(Date.now(), next);
    const nextGroups = expireStatusGroups(groups, Math.floor(reached / 1000));
    if (nextGroups !== groups) groups = nextGroups;
    scheduleExpiry();
  }, Math.max(1, next - nowMs));
}

async function reload(force: boolean): Promise<void> {
  if (!shellIsReady()) return;
  const generation = accountGeneration();
  const current = ++sequence;
  try {
    const list = await retryUntil(() => loadStatuses(force), {
      isCancelled: () =>
        current !== sequence || generation !== accountGeneration() || !shellIsReady(),
    });
    if (current !== sequence || generation !== accountGeneration() || !shellIsReady()) return;
    groups = list;
    scheduleExpiry();
  } catch {
    // Cancelado por bloqueo o cambio de cuenta, o sin respuesta: se conserva lo visible.
  }
}

/** Vacía el almacén y descarta respuestas en vuelo (bloqueo o cambio de cuenta). */
function clear(): void {
  sequence += 1;
  clearExpiryTimer();
  groups = [];
}

function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  onStatusUpdate(() => {
    if (!shellIsReady() || !acceptsUpdates()) return;
    void reload(true);
  });
  onAccountChange((change) => {
    if (change.type === 'reset') {
      clear();
      return;
    }
    if (shellIsReady()) void reload(true);
  });
  window.addEventListener('shell-lock-changed', (event) => {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) {
      clear();
      return;
    }
    if (shellIsReady()) void reload(true);
  });
  if (shellIsReady()) void reload(false);
}

/** Estado del anillo para una persona; leerlo dentro de la interfaz lo mantiene reactivo. */
function tone(jid: string): StatusTone {
  return statusToneFor(groups, jid);
}

/** Lo mostrado en el visor se refleja al instante en el anillo, sin esperar al sidecar. */
function markViewed(jid: string, id: string): void {
  const next = markStatusGroupViewed(groups, jid, id);
  if (next !== groups) groups = next as WaStatusGroup[];
}

export const statusPresence = {
  start,
  tone,
  markViewed,
  refresh: () => reload(true),
  clear,
};
