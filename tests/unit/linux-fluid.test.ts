import { describe, expect, test } from 'bun:test';
import { fluidNote } from '../../src/scripts/linux-graphics';
import type { GraphicsStatus } from '../../src/types/graphics';

const status = (extra: Partial<GraphicsStatus>): GraphicsStatus => ({
  nvidia: true, session: 'Wayland', safeMode: false, fluidWanted: false, fluidActive: false, ...extra,
}) as GraphicsStatus;

describe('Fluidez alta: texto del ajuste', () => {
  test('fuera de NVIDIA en Wayland y en modo seguro dice que no aplica', () => {
    expect(fluidNote(status({ nvidia: false }))).toBe('Solo hace falta con NVIDIA en Wayland.');
    expect(fluidNote(status({ session: 'X11' }))).toBe('Solo hace falta con NVIDIA en Wayland.');
    expect(fluidNote(status({ safeMode: true }))).toBe('No disponible en modo seguro.');
  });

  test('distingue apagada, activa y encendida sin efecto, y avisa del reinicio', () => {
    expect(fluidNote(status({}))).toStartWith('Apagada.');
    expect(fluidNote(status({ fluidWanted: true, fluidActive: true }))).toStartWith('Activa.');
    expect(fluidNote(status({ fluidWanted: true }))).toStartWith('Encendida, pero');
    expect(fluidNote(status({}))).toEndWith('Se aplica al reiniciar.');
  });
});
