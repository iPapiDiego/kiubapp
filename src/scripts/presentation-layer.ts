/**
 * Capa superior de la franja de presentación.
 * Un `<dialog>` modal deja inerte todo lo que no sea suyo, incluido un popover
 * de la capa superior: la franja se lleva dentro del diálogo mientras está
 * abierto para recibir el clic y el foco con Tab, y vuelve a su host con
 * `popover="manual"` al cerrarse o si el diálogo se desmonta sin cerrarse.
 * Sin medidas ni observadores propios.
 */
export interface IndicatorShell {
  parentElement: Element | null;
  hasAttribute(name: string): boolean;
  removeAttribute(name: string): void;
  setAttribute(name: string, value: string): void;
  matches(selector: string): boolean;
  hidePopover?: () => void;
  showPopover?: () => void;
}

type IndicatorRelease = (dialog: Element) => void;
let releaseHandler: IndicatorRelease | null = null;

/** El indicador registra aquí cómo soltar un diálogo que se desmonta. */
export function setIndicatorRelease(handler: IndicatorRelease | null): void {
  releaseHandler = handler;
}

/** Avisa al indicador de que un `<dialog>` se está desmontando. */
export function releaseIndicatorDialog(dialog: Element): void {
  releaseHandler?.(dialog);
}

/** Adjunto Svelte para cada `<dialog>`: al desmontarse devuelve la franja. */
export function indicatorDialog(node: Element): () => void {
  return () => {
    releaseIndicatorDialog(node);
  };
}

/** Último `<dialog open>` del documento, que es el diálogo modal superior. */
export function topOpenDialog(root: ParentNode): HTMLDialogElement | null {
  const dialogs = root.querySelectorAll<HTMLDialogElement>('dialog[open]');
  return dialogs.length > 0 ? (dialogs[dialogs.length - 1] ?? null) : null;
}

/** Coloca la franja dentro del diálogo modal o en su host, sin perder el popover. */
export function placeIndicator(
  shell: IndicatorShell,
  host: Element,
  dialog: HTMLDialogElement | null,
): void {
  if (dialog?.isConnected) {
    if (shell.parentElement !== dialog) {
      try {
        if (shell.matches(':popover-open')) shell.hidePopover?.();
      } catch {
        // Sin popover abierto sigue el camino normal.
      }
      shell.removeAttribute('popover');
      dialog.append(shell as unknown as Node);
    }
    return;
  }
  if (!host.isConnected) return;
  if (shell.parentElement !== host) {
    shell.removeAttribute('popover');
    shell.setAttribute('popover', 'manual');
    host.append(shell as unknown as Node);
  }
  try {
    if (shell.matches(':popover-open')) shell.hidePopover?.();
    shell.showPopover?.();
  } catch {
    // Sin capa superior la franja sigue fija en su posición.
  }
}

/** Al quitar la franja de un diálogo abierto, deja el foco dentro, nunca en body. */
export function focusInsideDialog(dialog: HTMLDialogElement, shell: Element): void {
  if (!dialog.isConnected || !dialog.open) return;
  const candidates = dialog.querySelectorAll<HTMLElement>(
    'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), ' +
    'button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
  );
  const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]');
  if (preferred && !shell.contains(preferred)) {
    preferred.focus({ preventScroll: true });
    return;
  }
  for (const candidate of candidates) {
    if (shell.contains(candidate)) continue;
    candidate.focus({ preventScroll: true });
    if (document.activeElement === candidate) return;
  }
  if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
  dialog.focus({ preventScroll: true });
}
