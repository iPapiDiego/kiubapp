import { expect, test } from 'bun:test';

const scenarios = [
  'un solo traspaso con todo el lote antes de subir',
  'cambio de chat y de sección a mitad de envío',
  'arrastre nuevo y texto a mitad de envío, en orden',
  'fallo y reintento tras cambiar de chat',
  'soltado en otro chat se descarta',
  'Rust recibe el chat activo',
  'si el traspaso falla no se pierde nada',
  'bloquear corta la cola',
  'descartar avisa al sidecar con el chat',
];

for (const scenario of scenarios) {
  test(`cola de adjuntos: ${scenario}`, () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/attachment-queue.ts', scenario], {
      cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
    });
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('ok');
  });
}
