/** E4: bloqueo sin TypeError, información flotante opaca y × en la ficha de persona. */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string): string => readFileSync(`${ROOT}/${path}`, 'utf8');

function run(file: string): string {
  const result = Bun.spawnSync([process.execPath, 'test', file], {
    cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 60_000,
  });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

describe('E4 · arreglos de interfaz', () => {
  test('bloquear con uno o dos paneles y con o sin información no lanza; la ficha tiene ×', () => {
    expect(run('./tests/fixtures/two-panes-ui-cases/lock-info.cases.ts')).toBe('');
  }, 70_000);

  test('la información flotante es opaca en los 7 temas y el cristal al máximo; al lado no cambia', () => {
    const panel = read('src/components/whatsapp/info/ChatInfoPanel.svelte');
    const floating = panel.slice(panel.indexOf('@container (max-width: 699.98px)'));
    expect(floating).toContain('background-color: var(--color-surface) !important');
    expect(floating).not.toContain('transparent');
    expect(floating).not.toContain('color-mix');
    const themes = ['light', 'dark', 'macos', 'oled', 'cristal-oscuro', 'cristal-puro', 'grafito-oscuro'];
    for (const theme of themes) {
      const css = read(`src/styles/themes/${theme}.css`);
      const match = css.match(/--color-surface:\s*(#[0-9a-fA-F]{3,8})\b/);
      expect(match, `tema ${theme} sin --color-surface opaco`).not.toBeNull();
      expect(match![1]).not.toMatch(/^#[0-9a-fA-F]{3,4}$|^#[0-9a-fA-F]{7,8}$/);
    }
  });
});
