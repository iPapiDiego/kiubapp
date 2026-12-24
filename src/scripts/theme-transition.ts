let latest = 0;

/**
 * Aplica un cambio de tema con fundido de toda la ventana mediante View Transitions.
 * Sin soporte, con reducción de movimiento o con la ventana oculta, aplica al instante.
 * `apply` puede llegar un cuadro más tarde, así que debe leer el estado vigente.
 */
export function withThemeTransition(apply: () => void): void {
  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    document.visibilityState !== 'visible' ||
    // WebKitGTK sin DMABUF puede fallar con View Transitions, y ahí van lentas.
    document.documentElement.classList?.contains('platform-linux') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    apply();
    return;
  }
  const root = document.documentElement;
  const run = ++latest;
  root.classList.add('theme-transition');
  const done = (): void => {
    if (run === latest) root.classList.remove('theme-transition');
  };
  const transition = document.startViewTransition(apply);
  // Otra transición que la interrumpa rechaza `ready`; el tema se aplica igualmente.
  transition.ready.catch(() => {});
  transition.finished.then(done, done);
}
