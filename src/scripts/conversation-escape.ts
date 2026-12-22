type EscapeEvent = Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'preventDefault'>;

/**
 * Cierra solo la primera capa abierta, en el orden dado, y marca el Esc como atendido
 * para que las capas de detrás (panel de información) no lo vuelvan a usar.
 */
export function closeOneLayer(event: EscapeEvent, layers: [open: boolean, close: () => void][]): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented) return false;
  const layer = layers.find(([open]) => open);
  if (!layer) return false;
  event.preventDefault();
  layer[1]();
  return true;
}
