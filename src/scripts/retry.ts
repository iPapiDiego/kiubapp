/** Esperas crecientes para reintentar cargas locales mientras arranca el sidecar. */
export const RETRY_DELAYS_MS = [100, 200, 400, 800, 1600] as const;

export class LoadCancelledError extends Error {
  constructor() {
    super('load_cancelled');
    this.name = 'LoadCancelledError';
  }
}

export interface RetryOptions {
  isCancelled?: () => boolean;
  shouldRetry?: (error: unknown) => boolean;
  maxAttempts?: number;
  delays?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reintenta una carga con espera creciente (100, 200, 400 ms…) hasta que responda.
 * Si `isCancelled` pasa a true (bloqueo, cambio de cuenta o de selección) se detiene.
 */
export async function retryUntil<T>(
  load: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const delays = options.delays ?? RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  const isCancelled = options.isCancelled ?? (() => false);
  let attempt = 0;
  for (;;) {
    if (isCancelled()) throw new LoadCancelledError();
    try {
      return await load();
    } catch (error) {
      if (isCancelled()) throw new LoadCancelledError();
      if (options.shouldRetry && !options.shouldRetry(error)) throw error;
      attempt += 1;
      if (options.maxAttempts !== undefined && attempt >= options.maxAttempts) throw error;
      const delay = delays[Math.min(attempt - 1, delays.length - 1)] ?? 100;
      await sleep(delay);
    }
  }
}
