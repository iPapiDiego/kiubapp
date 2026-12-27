/**
 * Sincroniza con Rust si hay dos paneles abiertos. Bloquea los arrastres solo
 * cuando hay dos paneles y Rust aún no confirma que son dos; reintenta con
 * espera creciente, sin intentos mientras la app está bloqueada.
 */
export interface SplitPanelModeOptions {
  twoPanels: () => boolean;
  send: (twoPanels: boolean) => Promise<void>;
  /** Con la app bloqueada no se llama a Rust; al desbloquear se reenvía. */
  locked?: () => boolean;
  /** Esperas crecientes entre reintentos; por defecto 100, 400, 1500 y 5000 ms. */
  backoffMs?: readonly number[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface SplitPanelModeDriver {
  /** Reenvía si el estado deseado no está confirmado o hay un fallo previo. */
  sync: () => void;
  /** Reenvía siempre (al desbloquear o recargar), aunque ya coincidiera. */
  resend: () => void;
  /** No se puede aceptar nada solo si hay dos paneles y el modo no está confirmado. */
  blocked: () => boolean;
  dispose: () => void;
}

const DEFAULT_BACKOFF = [100, 400, 1500, 5000] as const;

export function createSplitPanelMode(options: SplitPanelModeOptions): SplitPanelModeDriver {
  const backoff = options.backoffMs ?? DEFAULT_BACKOFF;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const isLocked = (): boolean => options.locked?.() === true;
  let confirmed: boolean | null = null;
  let inFlight = false;
  let failed = false;
  let forceNext = false;
  let needAfter = false;
  let retryCount = 0;
  let retryTimer: unknown = null;
  let disposed = false;
  let generation = 0;

  const clearRetry = (): void => {
    if (retryTimer !== null) {
      clearTimer(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleRetry = (): void => {
    if (disposed || retryTimer !== null || isLocked()) return;
    if (retryCount >= backoff.length) return;
    const delay = backoff[retryCount]!;
    retryCount += 1;
    retryTimer = setTimer(() => {
      retryTimer = null;
      if (!disposed) void attempt();
    }, delay);
  };

  async function attempt(): Promise<void> {
    if (disposed || inFlight || isLocked()) return;
    clearRetry();
    const target = options.twoPanels();
    forceNext = false;
    needAfter = false;
    inFlight = true;
    const serial = ++generation;
    try {
      await options.send(target);
      if (disposed || serial !== generation) return;
      inFlight = false;
      confirmed = target;
      failed = false;
      retryCount = 0;
      if (needAfter || options.twoPanels() !== target) {
        needAfter = false;
        if (!isLocked()) void attempt();
      }
    } catch {
      if (disposed || serial !== generation) return;
      inFlight = false;
      failed = true;
      if (isLocked()) return;
      scheduleRetry();
    }
  }

  function sync(): void {
    if (disposed) return;
    const desired = options.twoPanels();
    if (inFlight) {
      if (failed || forceNext || confirmed !== desired) needAfter = true;
      return;
    }
    if (!failed && confirmed === desired && !needAfter) return;
    if (isLocked()) return;
    // Nuevo intento pedido por un cambio de panel o el inicio de un arrastre.
    retryCount = 0;
    clearRetry();
    void attempt();
  }

  function resend(): void {
    if (disposed) return;
    forceNext = true;
    failed = false;
    retryCount = 0;
    clearRetry();
    if (inFlight) {
      needAfter = true;
      return;
    }
    if (isLocked()) return;
    void attempt();
  }

  return {
    sync,
    resend,
    blocked() {
      if (disposed) return false;
      // Con un solo panel el arrastre es como en HEAD aunque falte confirmar.
      if (!options.twoPanels()) return false;
      return inFlight || forceNext || failed || confirmed !== true;
    },
    dispose() {
      disposed = true;
      generation += 1;
      clearRetry();
      inFlight = false;
    },
  };
}
