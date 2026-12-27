/**
 * Interruptores de «dos chats lado a lado»: SPLIT_ENABLED (activo por defecto)
 * y SPLIT_WRITE (si false, el panel derecho es solo lectura con «Escribir aquí»).
 * Cada caso corre en su proceso porque los dobles de Tauri/DOM son globales.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(name: string, mode: string): string {
  const result = Bun.spawnSync(
    [process.execPath, 'test', `./tests/fixtures/two-panes-flags-cases/${name}.cases.ts`],
    {
      cwd: ROOT,
      env: { ...process.env, KIUB_SPLIT_TEST_MODE: mode },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 60_000,
    },
  );
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

describe('3e-3 · interruptores SPLIT_ENABLED y SPLIT_WRITE', () => {
  test('las dos constantes viven en split-flags.ts con los valores por defecto', () => {
    const source = readFileSync(`${ROOT}/src/scripts/split-flags.ts`, 'utf8');
    expect(source).toContain('export const SPLIT_ENABLED = true;');
    expect(source).toContain('export const SPLIT_WRITE = true;');
    expect(run('defaults', 'defaults')).toBe('');
  });

  test('SPLIT_ENABLED = false: «Abrir al lado» no existe en menú, fila ni paleta', () => {
    expect(run('off', 'off')).toBe('');
  });

  test('SPLIT_WRITE = true: el derecho escribe y no hay botón de solo lectura', () => {
    expect(run('write', 'on')).toBe('');
  });

  test('SPLIT_WRITE = false: el derecho es solo lectura y «Escribir aquí» los cambia de lado', () => {
    expect(run('readonly', 'readonly')).toBe('');
  });

  test('el activo no pinta franja ni etiqueta visible y se anuncia en el aria-label', () => {
    const pane = readFileSync(`${ROOT}/src/components/whatsapp/conversation/ConversationPane.svelte`, 'utf8');
    expect(pane).not.toContain('data-active-panel="true"');
    expect(pane).not.toContain('<Icon name="check_circle"');
    expect(pane).not.toContain('<span>Activo</span>');
    expect(pane).not.toMatch(/outline:\s*3px solid var\(--color-primary\)/);
    expect(pane).toContain("', panel activo'");
    expect(pane).toContain('aria-label={twoPanels ? panelLabel : undefined}');
  });
});
