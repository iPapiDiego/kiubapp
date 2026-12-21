import { describe, expect, test } from 'bun:test';
import { retryUntil } from '../../src/scripts/retry';

describe('límite de reintentos', () => {
  test('maxAttempts corta los reintentos y propaga el último fallo', async () => {
    let attempts = 0;
    let error = '';
    try {
      await retryUntil(
        () => {
          attempts += 1;
          return Promise.reject(new Error('sidecar_unavailable'));
        },
        { maxAttempts: 3, sleep: () => Promise.resolve() },
      );
    } catch (caught) {
      error = caught instanceof Error ? caught.message : '';
    }
    expect(attempts).toBe(3);
    expect(error).toBe('sidecar_unavailable');
  });
});
