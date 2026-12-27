import { listen } from '@tauri-apps/api/event';
import { onAccountChange } from './account-reset';
import { isTauriRuntime } from '../lib/platform';

/** Un intento por clic: al cancelar o cambiar de chat, las respuestas tardías se ignoran. */
export interface AttemptGuard {
  start(): number;
  cancel(): void;
  active(token: number): boolean;
}

export function createAttemptGuard(): AttemptGuard {
  let sequence = 0;
  return {
    start: () => ++sequence,
    cancel: () => { sequence += 1; },
    active: (token: number) => token === sequence,
  };
}

/**
 * Cierra una ventana abierta al bloquear la app o cambiar de cuenta.
 * Devuelve la baja; no dispara nada si se sale antes.
 */
export function watchAccountLock(oncancel: () => void): () => void {
  let alive = true;
  const cancel = (): void => { if (alive) oncancel(); };
  const stopAccount = onAccountChange((change) => {
    if (change.type === 'reset') cancel();
  });
  const onLock = (event: Event): void => {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) cancel();
  };
  const win = typeof window === 'undefined' ? null : window;
  win?.addEventListener?.('shell-lock-changed', onLock);
  return () => {
    alive = false;
    stopAccount();
    win?.removeEventListener?.('shell-lock-changed', onLock);
  };
}

/** Intro mientras se rellena un campo de texto: nunca debe enviar el formulario. */
export function blocksFormEnter(event: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
  const target = event.target as { tagName?: string } | null;
  return event.key === 'Enter' && target?.tagName === 'INPUT';
}

/** Estados que confirman que el mensaje ya salió o llegó. */
export function isConfirmedMessageStatus(status: string | null | undefined): boolean {
  return status === 'sent' || status === 'delivered' || status === 'read';
}

function clientMessageId(clientId: string): string {
  return clientId.replace(/-/g, '').toUpperCase();
}

interface FailedEntry {
  clientId: string;
  messageId: string;
}

export interface RetryClientIds {
  /** Id para un intento: el fallido vigente de esa clave o uno nuevo si no lo hay. */
  clientFor(key: string): string;
  /** Guarda el fallo del intento; un resultado no fallido no deja el id reutilizable. */
  markFailed(
    key: string,
    clientId: string,
    message?: { id?: string; status?: string | null } | null,
  ): void;
  /** Envío confirmado: olvida la clave y su clientId. */
  markSent(key: string, clientId?: string): void;
  /** Confirmación (sent/delivered/read) de un mensaje: olvida su fallo. */
  confirmMessage(messageId: string, status?: string | null): void;
  /** Olvida una clave concreta (por ejemplo, si la copia ya no es válida). */
  forget(key: string): void;
  /** Olvida todas las claves de un clientId (p. ej. Reintentar en la burbuja con éxito). */
  forgetClientId(clientId: string): void;
  /** Olvida todo. */
  reset(): void;
  /** Hay algún fallo pendiente de confirmar (para pruebas y vigilante). */
  hasFailed(): boolean;
}

export function createRetryClientIds(
  generate: () => string = () => crypto.randomUUID(),
  onChange?: (hasFailed: boolean) => void,
): RetryClientIds {
  const failed = new Map<string, FailedEntry>();
  let lastPending: boolean | null = null;
  const notify = (): void => {
    const pending = failed.size > 0;
    if (pending === lastPending) return;
    lastPending = pending;
    onChange?.(pending);
  };
  const removeByClientId = (clientId: string): boolean => {
    let changed = false;
    for (const [key, entry] of [...failed]) {
      if (entry.clientId === clientId) {
        failed.delete(key);
        changed = true;
      }
    }
    return changed;
  };
  return {
    clientFor(key: string): string {
      const existing = failed.get(key);
      if (existing) return existing.clientId;
      return generate();
    },
    markFailed(key, clientId, message) {
      if (message && message.status != null && message.status !== 'failed') {
        // Un resultado confirmado o pendiente no deja el id para reutilizar.
        const removedKey = failed.delete(key);
        if (removeByClientId(clientId) || removedKey) notify();
        return;
      }
      const messageId = (message?.id?.trim() || clientMessageId(clientId)).toUpperCase();
      if (!failed.has(key) && failed.size >= 200) {
        const oldest = failed.keys().next().value;
        if (oldest !== undefined) failed.delete(oldest);
      }
      failed.set(key, { clientId, messageId });
      notify();
    },
    markSent(key, clientId) {
      let changed = failed.delete(key);
      if (clientId && removeByClientId(clientId)) changed = true;
      if (changed) notify();
    },
    confirmMessage(messageId, status) {
      if (status != null && !isConfirmedMessageStatus(status)) return;
      const target = messageId.trim().toUpperCase();
      let changed = false;
      for (const [key, entry] of [...failed]) {
        if (entry.messageId === target) {
          failed.delete(key);
          changed = true;
        }
      }
      if (changed) notify();
    },
    forget(key) {
      if (failed.delete(key)) notify();
    },
    forgetClientId(clientId) {
      if (removeByClientId(clientId)) notify();
    },
    reset() {
      if (failed.size === 0) {
        // Sin claves no hay nada que notificar, pero sí un vigilante que soltar.
        if (lastPending !== false) notify();
        return;
      }
      failed.clear();
      notify();
    },
    hasFailed: () => failed.size > 0,
  };
}

let stopConfirmationWatch: (() => void) | null = null;

/** Un único vigilante compartido; se suelta al no quedar fallos pendientes. */
function startConfirmationWatch(): void {
  bindRetryReset();
  if (stopConfirmationWatch || !isTauriRuntime()) return;
  const ids = sharedRetryIds;
  let disposed = false;
  const unlistens: (() => void | Promise<void>)[] = [];
  const stop = (): void => {
    if (disposed) return;
    disposed = true;
    for (const fn of unlistens.splice(0)) {
      try {
        void fn();
      } catch {
        // La escucha ya no existía.
      }
    }
    if (stopConfirmationWatch === stop) stopConfirmationWatch = null;
  };
  stopConfirmationWatch = stop;
  const add = (fn: () => void | Promise<void>): void => {
    if (disposed) {
      try {
        void fn();
      } catch {
        // La escucha ya no existía.
      }
      return;
    }
    unlistens.push(fn);
  };
  const onUpsert = (payload: unknown): void => {
    const message = (payload as { message?: { id?: unknown; status?: unknown } } | null)?.message;
    if (!message || typeof message.id !== 'string' || typeof message.status !== 'string') return;
    if (isConfirmedMessageStatus(message.status)) ids.confirmMessage(message.id, message.status);
  };
  const onStatus = (payload: unknown): void => {
    const data = payload as { ids?: unknown; status?: unknown } | null;
    if (!data || !Array.isArray(data.ids) || typeof data.status !== 'string') return;
    if (!isConfirmedMessageStatus(data.status)) return;
    for (const id of data.ids) {
      if (typeof id === 'string') ids.confirmMessage(id, data.status);
    }
  };
  void Promise.all([
    listen<unknown>('wa://message-upsert', ({ payload }) => {
      if (!disposed) onUpsert(payload);
    }),
    listen<unknown>('wa://message-status', ({ payload }) => {
      if (!disposed) onStatus(payload);
    }),
  ])
    .then((fns) => {
      for (const fn of fns) add(fn);
    })
    .catch(() => {
      stop();
    });
}

let boundResetWindow: unknown = null;

function bindRetryReset(): void {
  const win = typeof window === 'undefined' ? null : window;
  if (!win || boundResetWindow === win) return;
  boundResetWindow = win;
  const target = win as unknown as EventTarget;
  if (typeof target.addEventListener !== 'function') return;
  target.addEventListener('shell-lock-changed', (event: Event) => {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) sharedRetryIds.reset();
  });
  target.addEventListener('wa-state-change', (event: Event) => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (state === 'logged_out' || state === 'unpaired') sharedRetryIds.reset();
  });
}

const sharedRetryIds = createRetryClientIds(
  () => crypto.randomUUID(),
  (hasFailed) => {
    if (hasFailed) startConfirmationWatch();
    else stopConfirmationWatch?.();
  },
);

/**
 * Ayudante compartido por las ventanas: un fallo conserva el clientId aunque
 * se cierre y se vuelva a abrir la ventana mientras sigan los mismos datos.
 * Escucha las confirmaciones existentes (una sola vez) y se vacía al bloquear
 * o cambiar de cuenta.
 */
export function retryClientIds(): RetryClientIds {
  bindRetryReset();
  return sharedRetryIds;
}
