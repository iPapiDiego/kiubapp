/**
 * Ahorro en segundo plano.
 *
 * Si la ventana lleva `SAVER_DELAY_MS` sin verse (minimizada, cerrada a la bandeja,
 * ⌘H, tapada o detrás de una app a pantalla completa) avisa a quien tenga cachés,
 * relojes o descargas para que los suelte o los pare, y al volver para que siga.
 * WKWebView informa `document.visibilityState` correctamente en todos esos casos,
 * así que no hace falta la oclusión nativa.
 *
 * No se toca el DOM a propósito: macOS ya marca las fotos decodificadas como
 * memoria recuperable, y quitarlas o medirlas con la ventana oculta hacía subir
 * la memoria unos 20 MB en el banco.
 */

export const SAVER_DELAY_MS = 3 * 60_000;

type Listener = (saving: boolean) => void;
type Timer = ReturnType<typeof setTimeout>;

export interface SaverDocument {
  visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface SaverDeps {
  doc: () => SaverDocument;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  delayMs?: number;
}

export function createBackgroundSaver(deps: SaverDeps) {
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer));
  const delay = deps.delayMs ?? SAVER_DELAY_MS;
  const listeners = new Set<Listener>();
  let saving = false;
  let hiddenAt: number | null = null;
  let timer: Timer | undefined;

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener(saving);
      } catch {
        // Un oyente que falle no debe dejar a los demás sin restaurar.
      }
    }
  }
  function enter(): void {
    if (saving || hiddenAt === null || deps.doc().visibilityState === 'visible') return;
    saving = true;
    notify();
  }
  function leave(): void {
    if (!saving) return;
    saving = false;
    notify();
  }
  function onVisibility(): void {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    if (deps.doc().visibilityState === 'visible') {
      hiddenAt = null;
      leave();
      return;
    }
    hiddenAt ??= now();
    if (!saving) timer = setTimer(enter, Math.max(0, delay - (now() - hiddenAt)));
  }

  return {
    isSaving: (): boolean => saving,
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    start(): () => void {
      const doc = deps.doc();
      doc.addEventListener('visibilitychange', onVisibility);
      onVisibility();
      return () => {
        doc.removeEventListener('visibilitychange', onVisibility);
        if (timer !== undefined) clearTimer(timer);
        timer = undefined;
        hiddenAt = null;
        leave();
      };
    },
  };
}

const saver = createBackgroundSaver({ doc: () => document });

export const isSaving = saver.isSaving;
export const onSaverChange = saver.subscribe;
export const startBackgroundSaver = saver.start;

/** Reloj de la interfaz: se detiene durante el ahorro y se pone al día al volver. */
export function startVisibleClock(
  tick: () => void,
  ms = 60_000,
  subscribe: (listener: Listener) => () => void = onSaverChange,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined = setInterval(tick, ms);
  const stop = subscribe((saving) => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    if (saving) return;
    tick();
    timer = setInterval(tick, ms);
  });
  return () => {
    stop();
    if (timer !== undefined) clearInterval(timer);
  };
}
