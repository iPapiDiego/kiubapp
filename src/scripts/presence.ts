import { isTauriRuntime } from '../lib/platform';
import { waSetPresence } from '../lib/tauri/wa';

export interface PresenceConditions {
  focused: boolean;
  visible: boolean;
  locked: boolean;
  connected: boolean;
}

type Timer = ReturnType<typeof setTimeout>;

export interface PresenceOptions {
  blurDelayMs?: number;
  setTimer?: (callback: () => void, delay: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}

export interface PresenceController {
  sync(state: PresenceConditions, force?: boolean): void;
  dispose(): void;
}

/** La app solo anuncia «en línea» con ventana enfocada, visible, desbloqueada y conectada. */
export function presenceDesired(state: PresenceConditions): boolean {
  return state.focused && state.visible && !state.locked && state.connected;
}

/** Serializa los envíos, evita repetir el mismo estado y reintenta tras un fallo. */
export function createPresenceController(
  send: (available: boolean) => Promise<unknown>,
  options: PresenceOptions = {},
): PresenceController {
  const delay = options.blurDelayMs ?? 3000;
  const setTimer = options.setTimer
    ?? ((callback: () => void, ms: number) => setTimeout(callback, ms) as unknown as Timer);
  const clearTimer = options.clearTimer
    ?? ((timer: Timer) => clearTimeout(timer as unknown as ReturnType<typeof setTimeout>));
  let queued: boolean | null = null;
  let blurTimer: Timer | null = null;
  let chain: Promise<void> = Promise.resolve();

  function enqueue(value: boolean, force: boolean): void {
    if (!force && value === queued) return;
    queued = value;
    chain = chain.then(async () => {
      try {
        await send(value);
      } catch {
        if (queued === value) queued = null;
      }
    });
  }

  function cancelBlur(): void {
    if (blurTimer !== null) {
      clearTimer(blurTimer);
      blurTimer = null;
    }
  }

  function sync(state: PresenceConditions, force = false): void {
    cancelBlur();
    if (!state.connected) {
      if (queued === true) enqueue(false, force);
      return;
    }
    if (state.locked || !state.visible) {
      enqueue(false, force);
      return;
    }
    if (!state.focused && !force) {
      blurTimer = setTimer(() => {
        blurTimer = null;
        enqueue(false, false);
      }, delay);
      return;
    }
    enqueue(presenceDesired(state), force);
  }

  function dispose(): void {
    cancelBlur();
    enqueue(false, false);
  }

  return { sync, dispose };
}

/** Conecta la presencia con foco, visibilidad, bloqueo y estado del sidecar. */
export function startPresence(): () => void {
  if (!isTauriRuntime()) return () => {};
  const controller = createPresenceController(waSetPresence);
  let focused = document.hasFocus();
  let visible = document.visibilityState === 'visible';
  let locked = document.documentElement.dataset.locked !== 'false';
  let connected = document.documentElement.dataset.waState === 'connected';
  const state = (): PresenceConditions => ({ focused, visible, locked, connected });

  const onFocus = (): void => {
    focused = true;
    controller.sync(state());
  };
  const onBlur = (): void => {
    focused = false;
    controller.sync(state());
  };
  const onVisibility = (): void => {
    visible = document.visibilityState === 'visible';
    controller.sync(state());
  };
  const onLock = (event: Event): void => {
    locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    controller.sync(state());
  };
  const onState = (event: Event): void => {
    const wasConnected = connected;
    connected = (event as CustomEvent<{ state?: string }>).detail?.state === 'connected';
    controller.sync(state(), connected && !wasConnected);
  };
  const onHide = (): void => controller.dispose();

  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('shell-lock-changed', onLock);
  window.addEventListener('wa-state-change', onState);
  window.addEventListener('pagehide', onHide);
  controller.sync(state());
  return () => {
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('shell-lock-changed', onLock);
    window.removeEventListener('wa-state-change', onState);
    window.removeEventListener('pagehide', onHide);
    controller.dispose();
  };
}
