import { describe, expect, test } from 'bun:test';
import { cachedOnce } from '../../src/scripts/official-app';

describe('consulta de la app oficial', () => {
  test('se hace una vez y no en cada llamada', async () => {
    let calls = 0;
    const ask = cachedOnce(async () => { calls += 1; return true; });
    expect([await ask(), await ask(), await ask()]).toEqual([true, true, true]);
    expect(calls).toBe(1);
  });

  test('si falla no se ofrece el botón y se vuelve a preguntar', async () => {
    let calls = 0;
    const ask = cachedOnce(async () => {
      calls += 1;
      if (calls === 1) throw new Error('ipc');
      return true;
    });
    expect([await ask(), await ask()]).toEqual([false, true]);
  });
});
