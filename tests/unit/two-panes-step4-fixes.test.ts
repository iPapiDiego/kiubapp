/**
 * Paso 4 de 3e: voz/arrastre con un panel (SPLIT_ENABLED=false) y respuestas
 * en curso al intercambiar los paneles. Cada grupo corre en su proceso.
 */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(file: string, env: Record<string, string> = {}): string {
  const result = Bun.spawnSync([process.execPath, 'test', file], {
    cwd: ROOT, env: { ...process.env, ...env },
    stdout: 'pipe', stderr: 'pipe', timeout: 60_000,
  });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError|AssertionError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

describe('3e-4 · un solo panel y cambio de lado durante una carga', () => {
  test('SPLIT_ENABLED=false: voz y arrastre con un solo panel se comportan como hoy', () => {
    expect(run('./tests/fixtures/two-panes-step4-cases/single.cases.ts', { KIUB_SPLIT_TEST_MODE: 'off' })).toBe('');
  });

  test('swapPanels durante primera página, anteriores, salto y envío en curso', () => {
    expect(run('./tests/fixtures/two-panes-step4-cases/swap-load.cases.ts')).toBe('');
    expect(run('./tests/fixtures/two-panes-step4-cases/swap-send.cases.ts')).toBe('');
  });

  test('swapPanels conserva la voz con su chat; cerrar su panel la cancela y el otro explica', () => {
    expect(run('./tests/fixtures/two-panes-step4-cases/voice-swap.cases.ts')).toBe('');
  });

  test('SPLIT_WRITE=false: el panel derecho no acepta archivos', () => {
    expect(run('./tests/fixtures/two-panes-step4-cases/readonly-drag.cases.ts', { KIUB_SPLIT_TEST_MODE: 'readonly' })).toBe('');
  });

  test('la respuesta de voz y la demo van al panel que muestra el chat de la nota', () => {
    expect(run('./tests/fixtures/two-panes-step4-cases/voice-routing.cases.ts')).toBe('');
  });

  test('si wa_set_drop_target falla se reintenta y cada arrastre envía el destino', () => {
    expect(run('./tests/fixtures/two-panes-step4-cases/drop-target.cases.ts')).toBe('');
  });

  test('el modo de dos paneles se reenvía al desbloquear, se reintenta y bloquea arrastres', () => {
    expect(run('./tests/fixtures/two-panes-split-mode.cases.ts')).toBe('');
  });
});
