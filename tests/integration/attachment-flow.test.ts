import { expect, test } from 'bun:test';

const scenarios = [
  'solo audios: texto aparte una sola vez',
  'audio y foto: pie en la foto, sin texto aparte',
  'respuesta citada una sola vez con texto aparte',
  'todo falla: el texto queda en la burbuja',
  'fallo, reintento y un único texto',
  'reintento con el mismo clientId y sin duplicar',
  'fallo en medio: los demás siguen y la bandeja queda vacía',
  'cambio de chat durante el envío',
];

for (const scenario of scenarios) {
  test(`adjuntos con controlador real: ${scenario}`, () => {
    const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/attachment-flow.ts', scenario], {
      cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
    });
    expect(result.stderr.toString()).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain('ok');
  });
}
