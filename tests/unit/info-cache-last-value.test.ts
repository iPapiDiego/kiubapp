/** Caché de último valor para información: peek/set, tope, invalidación y soltar. */
import { describe, expect, test } from 'bun:test';
import { createInfoCache } from '../../src/scripts/info-cache';

describe('caché de información: último valor + refresco', () => {
  test('peek enseña lo último aunque caduque y no se pierde si el refresco falla', async () => {
    let now = 0;
    let pending = Promise.withResolvers<string>();
    let calls = 0;
    const cache = createInfoCache(() => { calls += 1; return pending.promise; }, { ttlMs: 10, now: () => now });
    expect(cache.peek('a')).toBeUndefined();
    const first = cache.get('a');
    pending.resolve('viejo');
    expect(await first).toBe('viejo');
    expect(cache.peek('a')).toBe('viejo');
    now = 11;
    pending = Promise.withResolvers<string>();
    const second = cache.get('a');
    expect(cache.peek('a')).toBe('viejo');
    pending.reject(new Error('red'));
    await expect(second).rejects.toThrow('red');
    expect(cache.peek('a')).toBe('viejo');
    pending = Promise.withResolvers<string>();
    const third = cache.get('a');
    expect(calls).toBe(3);
    pending.resolve('nuevo');
    expect(await third).toBe('nuevo');
    expect(cache.peek('a')).toBe('nuevo');
  });

  test('set guarda el resultado local y respeta el tope; invalidar y soltar lo borran', async () => {
    const cache = createInfoCache<{ n: number }>(() => Promise.resolve({ n: 0 }), { limit: 2 });
    cache.set('a', { n: 1 });
    cache.set('b', { n: 2 });
    expect(cache.peek('a')).toEqual({ n: 1 });
    expect(cache.size).toBe(2);
    cache.set('c', { n: 3 });
    expect(cache.peek('a')).toBeUndefined();
    expect(cache.peek('c')).toEqual({ n: 3 });
    cache.invalidate('b');
    expect(cache.peek('b')).toBeUndefined();
    cache.release();
    expect(cache.peek('c')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  test('una respuesta vieja no pisa el último valor tras invalidar o soltar', async () => {
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    let call = 0;
    const cache = createInfoCache(() => (++call === 1 ? first.promise : second.promise));
    const one = cache.get('k');
    cache.invalidate('k');
    const two = cache.get('k');
    first.resolve('vieja');
    expect(await one).toBe('vieja');
    expect(cache.peek('k')).toBeUndefined();
    second.resolve('nueva');
    expect(await two).toBe('nueva');
    expect(cache.peek('k')).toBe('nueva');
  });
});

