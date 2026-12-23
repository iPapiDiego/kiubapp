/**
 * El panel solo atiende Esc si nadie lo atendió y no había menú, visor ni selector
 * abierto al pulsarlo. Se mira en captura: la capa puede desmontarse antes.
 */
export function createEscapeGuard(hasLayer: () => boolean) {
  const blocked = new WeakSet<KeyboardEvent>();
  return {
    capture(event: KeyboardEvent): void {
      if (event.key === 'Escape' && hasLayer()) blocked.add(event);
    },
    claims(event: KeyboardEvent): boolean {
      return event.key === 'Escape' && !event.defaultPrevented && !blocked.has(event);
    },
  };
}

/** Menús, visor y selectores visibles. */
export function hasOpenLayer(): boolean {
  return [...document.querySelectorAll('[role="dialog"], [role="menu"], dialog[open]')]
    .some((layer) => layer.getClientRects().length > 0);
}
