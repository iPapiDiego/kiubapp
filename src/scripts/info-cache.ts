/**
 * Caché corta en memoria: una sola petición por clave y ninguna respuesta tardía
 * repuebla lo que ya se soltó o se invalidó.
 */
export function createInfoCache<T>(
  load: (key: string) => Promise<T>,
  { ttlMs = 30_000, limit = 8, now = () => Date.now() } = {},
) {
  interface Entry { at: number; value: Promise<T> }
  const entries = new Map<string, Entry>();
  const listeners = new Set<(key: string | null) => void>();
  const notify = (key: string | null): void => listeners.forEach((listener) => listener(key));

  return {
    get size(): number {
      return entries.size;
    },
    get(key: string): Promise<T> {
      const known = entries.get(key);
      if (known && now() - known.at < ttlMs) return known.value;
      entries.delete(key);
      const entry: Entry = { at: now(), value: load(key) };
      entries.set(key, entry);
      while (entries.size > limit) entries.delete(entries.keys().next().value!);
      // Un fallo no se recuerda: reintentar vuelve a pedir.
      entry.value.catch(() => { if (entries.get(key) === entry) entries.delete(key); });
      return entry.value;
    },
    invalidate(key: string): void {
      entries.delete(key);
      notify(key);
    },
    /** Bloqueo, cierre de sesión o ahorro: todo fuera. */
    release(): void {
      entries.clear();
      notify(null);
    },
    /** `key` null significa que se soltó todo. */
    subscribe(listener: (key: string | null) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
