// RUTA FINAL: tests/unit/rich-outbox.test.ts
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
import { describe, expect, test } from 'bun:test';
import { RichOutbox } from '../../src/scripts/rich-outbox';

function gate<T>() {
  let resolve!: (value: T) => void; let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const tick = () => new Promise((done) => setTimeout(done, 0));

describe('cola de envíos nuevos', () => {
  test('dos clics no duplican y se respeta el orden del chat', async () => {
    const box = new RichOutbox(); const first = gate<string>(); const calls: string[] = [];
    const a = box.run('chat', 'id-1', () => { calls.push('1'); return first.promise; });
    const again = box.run('chat', 'id-1', () => { calls.push('1 bis'); return first.promise; });
    const b = box.run('chat', 'id-2', async () => { calls.push('2'); return 'dos'; });
    await tick();
    expect(calls).toEqual(['1']);
    first.resolve('uno');
    expect(await Promise.all([a, again, b])).toEqual(['uno', 'uno', 'dos']);
    expect(calls).toEqual(['1', '2']);
  });
  test('tras un fallo se puede reintentar con el mismo id', async () => {
    const box = new RichOutbox();
    await expect(box.run('chat', 'id', async () => { throw new Error('cut'); })).rejects.toThrow('cut');
    expect(await box.run('chat', 'id', async () => 'ok')).toBe('ok');
  });
  test('cambio de cuenta: nada encolado sale y lo que vuelve se descarta', async () => {
    const box = new RichOutbox(); const first = gate<string>(); let queued = false;
    const a = box.run('chat', 'id-1', () => first.promise);
    const b = box.run('chat', 'id-2', async () => { queued = true; return 'dos'; });
    box.clear();
    first.resolve('uno');
    expect(await a).toBeNull();
    expect(await b).toBeNull();
    expect(queued).toBe(false);
  });
});
