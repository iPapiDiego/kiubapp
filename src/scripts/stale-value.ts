/**
 * Último valor cargado, solo en memoria: se enseña mientras se vuelve a pedir,
 * las peticiones simultáneas comparten una y `clear` descarta las respuestas en vuelo.
 */
export function createStaleValue<T>(load: () => Promise<T>) {
  let value: T | null = null;
  let pending: Promise<T | null> | null = null;
  let epoch = 0;

  return {
    peek: (): T | null => value,
    /** Resuelve null si se vació mientras se cargaba; rechaza si la carga falla. */
    refresh(): Promise<T | null> {
      if (pending) return pending;
      const mine = epoch;
      const request: Promise<T | null> = load()
        .then((next) => {
          if (mine !== epoch) return null;
          value = next;
          return next;
        })
        .finally(() => { if (pending === request) pending = null; });
      pending = request;
      return request;
    },
    clear(): void {
      epoch += 1;
      value = null;
      pending = null;
    },
  };
}
