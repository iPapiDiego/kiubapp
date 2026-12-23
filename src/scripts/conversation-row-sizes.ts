/** Alturas medidas de las filas de la lista virtual, aplicadas una vez por cuadro. */
export function createRowSizes(measured: Map<string, number>, ongrow: () => void) {
  const queued = new Map<string, number>();
  let frame: number | null = null;

  /** `true` si cambió la altura de una fila que ya estaba medida. */
  function queue(key: string, height: number): boolean {
    if (!(height > 0)) return false;
    const known = queued.get(key) ?? measured.get(key);
    if (known !== undefined && Math.abs(known - height) <= 0.5) return false;
    queued.set(key, height);
    const resized = known !== undefined;
    if (frame !== null) return resized;
    frame = requestAnimationFrame(() => {
      frame = null;
      const entries = [...queued];
      queued.clear();
      for (const [pendingKey, value] of entries) {
        const current = measured.get(pendingKey);
        if (current === undefined || Math.abs(current - value) > 0.5) measured.set(pendingKey, value);
      }
    });
    return resized;
  }

  return {
    measure(node: HTMLElement, key: string) {
      const update = () => queue(key, node.getBoundingClientRect().height);
      update();
      // Una fila que crece (reacción, edición) sigue al final antes de pintarse.
      const observer = new ResizeObserver(() => { if (update()) ongrow(); });
      observer.observe(node);
      return {
        update(next: string) { key = next; update(); },
        destroy: () => observer.disconnect(),
      };
    },
    dispose(): void {
      if (frame !== null) cancelAnimationFrame(frame);
    },
  };
}
