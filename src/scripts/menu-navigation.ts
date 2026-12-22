/** Navegación por teclado de menús verticales: flechas con vuelta y Inicio/Fin. */
export function nextMenuIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}

/** Siguiente elemento enfocable al tabular dentro de un diálogo modal (ciclo). */
export function cycleFocusIndex(
  current: number,
  count: number,
  backwards = false,
): number | null {
  if (count <= 0) return null;
  if (current < 0) return backwards ? count - 1 : 0;
  if (backwards) return current <= 0 ? count - 1 : current - 1;
  return current >= count - 1 ? 0 : current + 1;
}
