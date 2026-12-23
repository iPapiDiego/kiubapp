/** Aviso discreto «Actualización lista», una vez por versión mientras la app siga abierta. */
const shown = new Set<string>();

export function announceReady(version: string, openAbout: () => void): void {
  if (shown.has(version)) return;
  shown.add(version);
  const toast = document.createElement('div');
  toast.id = 'updater-ready-toast';
  toast.setAttribute('role', 'status');
  toast.className =
    'fixed bottom-gutter-md left-1/2 z-50 flex -translate-x-1/2 items-center gap-gutter-sm rounded-full border border-glass-specular [background:linear-gradient(var(--color-surface-container-high),var(--color-surface-container-high)),var(--color-background,#111)] px-gutter-md py-gutter-xs text-body-sm text-on-surface shadow-md';
  const text = document.createElement('span');
  text.textContent = 'Actualización lista';
  const button = (label: string, action?: () => void) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.className =
      'min-h-11 rounded-full px-gutter-sm font-label text-label-lg text-primary focus-visible:outline-2 focus-visible:outline-primary';
    element.addEventListener('click', () => {
      toast.remove();
      action?.();
    });
    return element;
  };
  toast.append(text, button('Ver', openAbout), button('Cerrar'));
  document.body.append(toast);
}
