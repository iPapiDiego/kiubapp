import { describe, expect, test } from 'bun:test';
import { LoadCancelledError, retryUntil } from '../../src/scripts/retry';

describe('reintentos con espera corta', () => {
  test('reintenta con 100, 200 y 400 ms hasta que responde', async () => {
    const waits: number[] = [];
    let attempts = 0;
    const result = await retryUntil(
      () => {
        attempts += 1;
        if (attempts < 4) return Promise.reject(new Error('sidecar_unavailable'));
        return Promise.resolve('ok');
      },
      {
        sleep: (ms) => {
          waits.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(4);
    expect(waits).toEqual([100, 200, 400]);
  });

  test('se detiene al cancelar sin volver a pedir datos', async () => {
    let attempts = 0;
    let cancelled = false;
    await expect(
      retryUntil(
        () => {
          attempts += 1;
          return Promise.reject(new Error('sidecar_unavailable'));
        },
        {
          sleep: () => {
            cancelled = true;
            return Promise.resolve();
          },
          isCancelled: () => cancelled,
        },
      ),
    ).rejects.toBeInstanceOf(LoadCancelledError);
    expect(attempts).toBe(1);
  });
});
