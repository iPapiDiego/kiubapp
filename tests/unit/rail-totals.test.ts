import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { followRailTotal, publishRailTotal } from '../../src/scripts/rail-totals';

const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
beforeAll(() => {
  Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
});
afterAll(() => {
  if (previous) Object.defineProperty(globalThis, 'window', previous);
  else Reflect.deleteProperty(globalThis, 'window');
});

const detail = (event: Event): number => (event as CustomEvent<number>).detail;

describe('totales de la barra lateral', () => {
  test('quien se suscribe tarde recibe el último total publicado', () => {
    publishRailTotal('channels-unread-total', 1);
    publishRailTotal('channels-unread-total', 3);
    const seen: number[] = [];
    followRailTotal('channels-unread-total', (event) => seen.push(detail(event)));
    expect(seen).toEqual([3]);
  });

  test('sin total previo solo llegan los eventos posteriores', () => {
    const seen: number[] = [];
    followRailTotal('communities-unread-total', (event) => seen.push(detail(event)));
    expect(seen).toEqual([]);
    publishRailTotal('communities-unread-total', 0);
    publishRailTotal('communities-unread-total', 2);
    expect(seen).toEqual([0, 2]);
  });
});
