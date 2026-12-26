/** Aviso «escribiendo» con espera de 250 ms y cierre a los 2 s sin teclear. */
export function createTypingNotifier(ontyping: (typing: boolean) => void) {
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let sent = false;

  function reset(): void {
    if (startTimer) clearTimeout(startTimer);
    if (stopTimer) clearTimeout(stopTimer);
    startTimer = undefined;
    stopTimer = undefined;
  }

  function stop(): void {
    reset();
    if (sent) {
      sent = false;
      ontyping(false);
    }
  }

  /** Programa el aviso al escribir; un texto vacío lo cancela. */
  function update(text: string): void {
    reset();
    if (!text.trim()) {
      if (sent) {
        sent = false;
        ontyping(false);
      }
      return;
    }
    if (!sent) {
      startTimer = setTimeout(() => {
        sent = true;
        ontyping(true);
      }, 250);
    }
    stopTimer = setTimeout(() => {
      stopTimer = undefined;
      if (sent) {
        sent = false;
        ontyping(false);
      }
    }, 2000);
  }

  return { update, stop, get active() { return sent; } };
}

export type TypingNotifier = ReturnType<typeof createTypingNotifier>;
