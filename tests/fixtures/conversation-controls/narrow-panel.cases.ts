/** Fallo 6: la cabecera estrecha se decide por el ancho del PANEL, no de la ventana. */
import { afterEach, describe, expect, test } from 'bun:test';
import { single, split, reset, wait, type Mounted } from '../two-panes-ui/panes';

const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];
class FakeResizeObserver {
  private entry: { callback: ResizeObserverCallback; targets: Element[] };
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, targets: [] };
    observers.push(this.entry);
  }
  observe(target: Element): void { this.entry.targets.push(target); }
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;

function triggerResize(): void {
  for (const entry of [...observers]) entry.callback([], {} as ResizeObserver);
}

function setWidth(panel: Mounted, width: number): void {
  panel.root!.getBoundingClientRect = () => ({
    left: 0, right: width, top: 0, bottom: 900, width, height: 900,
  });
}

function button(panel: Mounted, label: string): any {
  return panel.shown('button').find((node) =>
    node.names.includes('aria-label') && String(node.get('aria-label')) === label);
}

afterEach(async () => {
  observers.length = 0;
  await reset();
});

describe('v160 · cabecera según el ancho del panel', () => {
  test('con un solo chat ancho no cambia nada: llamada y videollamada visibles, sin «Más»', async () => {
    const only = await single('a');
    setWidth(only, 760);
    triggerResize();
    await wait();
    expect(button(only, 'Iniciar videollamada')).toBeDefined();
    expect(button(only, 'Llamar por voz')).toBeDefined();
    expect(button(only, 'Más')).toBeUndefined();
    expect(button(only, 'Buscar en este chat')).toBeDefined();
    expect(button(only, 'Archivos multimedia compartidos')).toBeDefined();
  });

  test('dos paneles: el estrecho pasa llamadas a «Más» y el ancho las conserva', async () => {
    const { left, right } = await split('a', 'b');
    setWidth(left, 420);
    setWidth(right, 560);
    triggerResize();
    await wait();

    expect(button(left, 'Más')).toBeDefined();
    expect(button(left, 'Iniciar videollamada')).toBeUndefined();
    expect(button(left, 'Llamar por voz')).toBeUndefined();
    expect(button(left, 'Buscar en este chat')).toBeDefined();
    expect(button(left, 'Archivos multimedia compartidos')).toBeDefined();
    expect(button(left, 'Cerrar panel')).toBeDefined();

    expect(button(right, 'Más')).toBeUndefined();
    expect(button(right, 'Iniciar videollamada')).toBeDefined();
    expect(button(right, 'Llamar por voz')).toBeDefined();
    expect(button(right, 'Buscar en este chat')).toBeDefined();
    expect(button(right, 'Archivos multimedia compartidos')).toBeDefined();
    expect(button(right, 'Cerrar panel')).toBeDefined();

    button(left, 'Más').get('onclick')({
      clientX: 700, clientY: 30,
      currentTarget: { getBoundingClientRect: () => ({ left: 700, right: 732, top: 10, bottom: 42 }) },
    });
    await wait();
    const menu = left.props('ContextMenu');
    expect(menu.items.map((item: any) => item.label)).toEqual(['Videollamada', 'Llamada de voz']);
    expect(menu.open).toBe(true);
  });
});
