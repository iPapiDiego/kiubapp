/**
 * Un `<dialog>` abierto con `showModal` sigue siendo modal aunque su contenedor
 * se oculte, y deja sin responder la pantalla de PIN. Al bloquear se cierran sin
 * avisar a su componente, que conserva su estado, y al desbloquear se reabren.
 */
let suspended: HTMLDialogElement[] = [];

export function suspendDialogs(): void {
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
    if (!suspended.includes(dialog)) suspended.push(dialog);
    dialog.close();
  }
}

export function resumeDialogs(): void {
  if (!suspended.length) return;
  const pending = suspended;
  suspended = [];
  // La sección se vuelve a mostrar después, en el mismo turno.
  queueMicrotask(() => {
    for (const dialog of pending) {
      // Sin contenido: su componente lo dio por cerrado mientras estaba bloqueada.
      // La franja de presentación puede vivir dentro del diálogo y no cuenta.
      const first = dialog.firstElementChild as (Element & { matches?: (selector: string) => boolean }) | null;
      const hasContent = Boolean(first && !(typeof first.matches === 'function'
        && first.matches('[data-presentation-indicator]')));
      if (dialog.isConnected && !dialog.open && hasContent) dialog.showModal();
    }
  });
}
