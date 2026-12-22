import type { Message } from '../types/wa';

export const PHOTO_MAX_AUTO_ATTEMPTS = 3;
const attempts = new Map<string, { count: number; next: number }>();
const keyFor = (message: Message): string => `${message.chat_jid}:${message.id}`;

/** Fotos que el teléfono o el canal ya no conservan: definitivo en esta sesión. */
const gone = new Set<string>();
export const isPhotoGone = (message: Message): boolean => gone.has(keyFor(message));
export function markPhotoGone(message: Message): void { gone.add(keyFor(message)); }

const phoneListeners = new Set<(key: string) => void>();
/** Avisa cuando una descarga (clave `chat:id`) pasa a esperar al teléfono. */
export function onPhoneRequest(listener: (key: string) => void): () => void {
  phoneListeners.add(listener);
  return () => { phoneListeners.delete(listener); };
}
export function notifyPhoneRequest(key: string): void {
  for (const listener of [...phoneListeners]) listener(key);
}

/** Reserva un intento automático por foto y devuelve la espera restante en milisegundos. */
export function photoRetryDelay(message: Message, now = Date.now()): number | null {
  if (isPhotoGone(message)) return null;
  const state = attempts.get(keyFor(message));
  if (state && state.count >= PHOTO_MAX_AUTO_ATTEMPTS) return null;
  return Math.max(0, (state?.next ?? now) - now);
}

/** Registra el inicio real para que salir de pantalla no consuma intentos. */
export function recordPhotoAttempt(message: Message, now = Date.now()): void {
  const key = keyFor(message);
  const count = (attempts.get(key)?.count ?? 0) + 1;
  attempts.set(key, { count, next: now + 1000 * 2 ** (count - 1) });
}

export function clearPhotoAttempts(): void { attempts.clear(); }

export type PhotoStatus = 'loading' | 'offline' | 'failed' | 'phone' | 'gone';
export function photoFailureStatus(error: unknown, online: boolean): PhotoStatus {
  if (!online) return 'offline';
  if (error === 'media_gone') return 'gone';
  if (error === 'media_phone_unreachable') return 'failed';
  return 'failed';
}

/** Invalida las respuestas que atravesaron un bloqueo, incluso tras desbloquear. */
export function createPhotoPrivacyGuard(): { invalidate(): void; token(): number; valid(token: number): boolean } {
  let generation = 0;
  return {
    invalidate: () => { generation += 1; },
    token: () => generation,
    valid: (token) => token === generation,
  };
}
