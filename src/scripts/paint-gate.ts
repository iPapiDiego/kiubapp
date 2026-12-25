import { isLinux } from './linux-lite';

/**
 * Solo en Linux (macOS monta al momento, como antes). Aplaza el montaje de la conversación al fotograma siguiente: en el primero ya se ven la
 * sección, la pastilla y la lista, y el hueco de la conversación queda vacío. Pedirlo otra vez
 * anula lo anterior, así que al cambiar rápido solo se monta la última.
 */
export function createPaintGate(set: (painted: boolean) => void, enabled = isLinux()) {
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel(): void {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
    frame = timer = undefined;
  }
  return {
    /** Vacía el hueco y llama a `ready` cuando ese vacío ya se ha pintado. */
    hold(ready: () => void): void {
      cancel();
      const open = (): void => { set(true); ready(); };
      // Sin fotogramas (pruebas) o con la ventana oculta, donde no llegan, no se espera.
      if (!enabled || typeof requestAnimationFrame !== 'function' || document.visibilityState === 'hidden') return open();
      set(false);
      frame = requestAnimationFrame(() => {
        frame = undefined;
        timer = setTimeout(() => { timer = undefined; open(); }, 0);
      });
    },
    cancel,
  };
}
