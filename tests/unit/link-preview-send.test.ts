/** C3: el enlace enviado antes de que llegue su tarjeta espera como mucho 2 s. */
import { describe, expect, test } from 'bun:test';

const scenarios = [
  'llega-a-tiempo', 'no-llega', 'falla', 'vista-durante-deshacer', 'deshacer',
  'segundo-mensaje', 'segundo-archivo', 'doble-intro', 'cambio-de-chat', 'bloqueo',
  'otro-enlace', 'otra-cuenta', 'respuesta-privada',
];

describe('envío de enlaces con la vista previa en vuelo (C3)', () => {
  for (const name of scenarios) {
    test(name, () => {
      const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/link-preview-send-scenarios.ts', name], {
        cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
      });
      expect(result.stderr.toString()).toBe('');
      expect(result.stdout.toString()).toContain(`ok ${name}`);
    }, 20_000);
  }
});
