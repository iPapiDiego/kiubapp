/**
 * Caché corta en memoria: una sola petición por clave y ninguna respuesta tardía
 * repuebla lo que ya se soltó o se invalidó. Guarda además el último valor resuelto
 * (`peek`) para enseñarlo al instante mientras se refresca detrás.
 */
export function createInfoCache<T>(
  load: (key: string) => Promise<T>,
  { ttlMs = 30_000, limit = 8, now = () => Date.now() } = {},
) {
  interface Entry { at: number; value: Promise<T>; current: boolean }
  const entries = new Map<string, Entry>();
  /** Último valor resuelto (aunque haya caducado): LRU con el mismo tope. */
  const last = new Map<string, T>();
  const listeners = new Set<(key: string | null) => void>();
  let generation = 0;
  const notify = (key: string | null): void => listeners.forEach((listener) => listener(key));

  function trimLast(): void {
    while (last.size > limit) last.delete(last.keys().next().value!);
  }
  function remember(key: string, value: T): void {
    last.delete(key);
    last.set(key, value);
    trimLast();
  }
  function evictExtra(): void {
    while (entries.size > limit) {
      const key = entries.keys().next().value!;
      entries.delete(key);
      last.delete(key);
    }
  }

  return {
    get size(): number {
      return entries.size;
    },
    /** Último valor resuelto para la clave, aunque haya caducado el TTL. */
    peek(key: string): T | undefined {
      return last.get(key);
    },
    /** Guarda un valor ya resuelto (p. ej. la respuesta local) sin pedir nada. */
    set(key: string, value: T): void {
      entries.delete(key);
      const entry: Entry = { at: now(), value: Promise.resolve(value), current: true };
      entries.set(key, entry);
      remember(key, value);
      evictExtra();
    },
    get(key: string): Promise<T> {
      const known = entries.get(key);
      if (known && now() - known.at < ttlMs) return known.value;
      entries.delete(key);
      const entry: Entry = { at: now(), value: undefined as unknown as Promise<T>, current: true };
      const request = load(key);
      entry.value = request;
      entries.set(key, entry);
      evictExtra();
      request.then(
        (value) => {
          if (entries.get(key) === entry) remember(key, value);
        },
        () => {
          if (entries.get(key) === entry) entries.delete(key);
        },
      );
      return request;
    },
    invalidate(key: string): void {
      entries.delete(key);
      last.delete(key);
      notify(key);
    },
    /** Cambia con cada release para que las respuestas tardías no repueblen la caché. */
    get generation(): number {
      return generation;
    },
    /** Bloqueo, cierre de sesión o ahorro: todo fuera. */
    release(): void {
      generation += 1;
      entries.clear();
      last.clear();
      notify(null);
    },
    /** `key` null significa que se soltó todo. */
    subscribe(listener: (key: string | null) => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
