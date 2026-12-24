import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createPaintGate } from '../../src/scripts/paint-gate';

const frames = new Map<number, () => void>();
let next = 0;
const scope = globalThis as unknown as Record<string, unknown>;
const saved = ['requestAnimationFrame', 'cancelAnimationFrame', 'document'].map((key) => [key, scope[key]] as const);
const doc = { visibilityState: 'visible' };

beforeAll(() => {
  scope.requestAnimationFrame = (callback: () => void) => { frames.set(++next, callback); return next; };
  scope.cancelAnimationFrame = (id: number) => { frames.delete(id); };
  scope.document = doc;
});
afterAll(() => { for (const [key, value] of saved) scope[key] = value; });

async function paint(): Promise<void> {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback());
  await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('montaje de la conversación en dos fotogramas', () => {
  test('el primer fotograma queda vacío y al cambiar deprisa solo se monta la última', async () => {
    const states: boolean[] = [];
    const mounted: string[] = [];
    const gate = createPaintGate((painted) => states.push(painted), true);
    for (const chat of ['a', 'b', 'c']) gate.hold(() => mounted.push(chat));
    expect(states.at(-1)).toBe(false);
    expect(mounted).toEqual([]);
    await paint();
    expect(mounted).toEqual(['c']);
    expect(states.at(-1)).toBe(true);
  });

  test('fuera de Linux se monta al momento', () => {
    const mounted: string[] = [];
    createPaintGate(() => {}, false).hold(() => mounted.push('a'));
    expect(mounted).toEqual(['a']);
  });

  test('desmontar anula lo pendiente y con la ventana oculta no se espera', async () => {
    const mounted: string[] = [];
    const gate = createPaintGate(() => {}, true);
    gate.hold(() => mounted.push('a'));
    gate.cancel();
    await paint();
    expect(mounted).toEqual([]);
    doc.visibilityState = 'hidden';
    gate.hold(() => mounted.push('b'));
    expect(mounted).toEqual(['b']);
    doc.visibilityState = 'visible';
  });
});
