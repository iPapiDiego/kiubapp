/** Lógica pura para la vinculación por número de teléfono y el código de pareo. */

/** Devuelve el número solo con dígitos (8–15 con prefijo de país) o null si no es válido. */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\+?[0-9\s()-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  return /^[0-9]{8,15}$/.test(digits) ? digits : null;
}

/** Indica si el número introducido es válido para vincular por teléfono. */
export function validPhone(raw: string): boolean {
  return normalizePhone(raw) !== null;
}

/** Normaliza el código de vinculación al formato XXXX-XXXX. */
export function formatPairCode(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

/** Formatea una cuenta atrás en segundos como m:ss, sin valores negativos. */
export function formatCountdown(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? totalSeconds : 0;
  const seconds = Math.max(0, Math.floor(safe));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
