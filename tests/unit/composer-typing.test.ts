import { describe, expect, test } from 'bun:test';
import { createTypingNotifier } from '../../src/scripts/composer-typing';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('aviso de «escribiendo» del compositor', () => {
  test('avisa a los 250 ms una sola vez y se apaga con stop', async () => {
    const seen: boolean[] = [];
    const notifier = createTypingNotifier((value) => seen.push(value));
    notifier.update('hola');
    expect(seen).toEqual([]);
    await sleep(300);
    expect(seen).toEqual([true]);
    notifier.update('hola más');
    expect(seen).toEqual([true]);
    notifier.stop();
    expect(seen).toEqual([true, false]);
    notifier.update('   ');
    expect(seen).toEqual([true, false]);
  });

  test('vaciar el texto cancela el aviso pendiente sin llegar a enviarlo', async () => {
    const seen: boolean[] = [];
    const notifier = createTypingNotifier((value) => seen.push(value));
    notifier.update('a');
    notifier.update('  ');
    await sleep(300);
    expect(seen).toEqual([]);
    notifier.stop();
  });
});
