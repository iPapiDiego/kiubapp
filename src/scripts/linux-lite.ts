/** Ajustes de fluidez solo para Linux (WebKitGTK). En macOS todo devuelve lo de siempre. */

export function isLinux(): boolean {
  return typeof document !== 'undefined'
    && document.documentElement?.classList?.contains('platform-linux') === true;
}

/** En Linux agrupa las llamadas en un fotograma; fuera de Linux llama al momento. */
export function perFrame(run: () => void): () => void {
  let pending = false;
  return () => {
    if (!isLinux()) {
      run();
      return;
    }
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      run();
    });
  };
}
