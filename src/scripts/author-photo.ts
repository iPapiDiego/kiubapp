import { isAccountResetState } from './account-reset';
import { loadChatAvatar, onChatAvatarUpdated } from './chat-avatar';

type Done = (png: string) => void;

/**
 * Cola de fotos de autores: pocas peticiones a la vez, una por persona, y las
 * que no dieron foto no se repiten hasta reconectar o desbloquear.
 */
export function createPhotoQueue(
  load: (jid: string) => Promise<string | null>,
  limit = 3,
  delayMs = 120,
) {
  const waiting = new Map<string, Set<Done>>();
  const running = new Map<string, Set<Done>>();
  const missing = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let epoch = 0;

  function schedule(): void {
    if (timer === null && waiting.size > 0 && running.size < limit) {
      timer = setTimeout(pump, delayMs);
    }
  }

  function pump(): void {
    timer = null;
    for (const [jid, listeners] of waiting) {
      if (running.size >= limit) break;
      waiting.delete(jid);
      running.set(jid, listeners);
      const started = epoch;
      void load(jid).catch(() => null).then((png) => {
        if (started !== epoch) return;
        running.delete(jid);
        if (!png) missing.add(jid);
        else listeners.forEach((done) => done(png));
        schedule();
      });
    }
  }

  return {
    /** Devuelve la cancelación: una fila que sale de pantalla no llega a pedir. */
    request(jid: string, done: Done): () => void {
      if (!jid || missing.has(jid)) return () => {};
      const listeners = running.get(jid) ?? waiting.get(jid) ?? new Set<Done>();
      listeners.add(done);
      if (!running.has(jid)) waiting.set(jid, listeners);
      schedule();
      return () => {
        listeners.delete(done);
        if (listeners.size === 0 && waiting.get(jid) === listeners) waiting.delete(jid);
      };
    },
    forget(jid: string): void {
      missing.delete(jid);
    },
    reset(): void {
      epoch += 1;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      waiting.clear();
      running.clear();
      missing.clear();
    },
  };
}

export const authorPhotos = createPhotoQueue(loadChatAvatar);
onChatAvatarUpdated((jid) => { authorPhotos.forget(jid); });

if (typeof window !== 'undefined') {
  let connection = '';
  window.addEventListener('shell-lock-changed', () => authorPhotos.reset());
  window.addEventListener('wa-state-change', (event) => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (typeof state !== 'string' || state === connection) return;
    connection = state;
    if (state === 'connected' || isAccountResetState(state)) authorPhotos.reset();
  });
}
