/**
 * Revisión del paso 3: SplitView real (un chat, dos, cerrar y ventana estrecha),
 * colocación equivalente a HEAD y conservación al intercambiar paneles.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(file: string, env: Record<string, string> = {}): string {
  const result = Bun.spawnSync([process.execPath, 'test', file], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 60_000,
  });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

describe('revisión del paso 3 de dos chats', () => {
  test('SplitView real: sin chat, un chat, dos, cerrar uno y ventana estrecha', () => {
    expect(run('./tests/fixtures/two-panes-flags-cases/splitview.cases.ts')).toBe('');
  });

  test('«Escribir aquí» conserva borrador, cita, edición, adjuntos, texto en espera y lectura', () => {
    expect(run('./tests/fixtures/two-panes-flags-cases/swap.cases.ts')).toBe('');
  });

  test('el intercambio de controladores es atómico y nunca muestra el mismo chat en ambos', () => {
    expect(run('./tests/fixtures/two-panes-step2-cases/swap.cases.ts')).toBe('');
  });

  test('colocación: el main y el slot conservan las clases de HEAD y ningún CSS usa hijos directos', () => {
    const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
    const pane = read('src/components/whatsapp/conversation/ConversationPane.svelte');
    const head = Bun.spawnSync(['git', 'show', 'HEAD:src/components/whatsapp/conversation/ConversationPane.svelte'], { cwd: ROOT });
    const headPane = head.stdout.toString();
    const mainClass = 'class="glass-main absolute inset-0 z-10 flex h-full min-h-0 min-w-0 text-on-surface"';
    expect(headPane).toContain(mainClass);
    expect(pane).toContain(mainClass);
    expect(read('src/pages/index.astro')).toContain('<div id="conversation-slot" class="relative h-full min-h-0">');

    const split = read('src/components/whatsapp/conversation/SplitView.svelte');
    expect(split).toContain('class="split-view relative flex h-full min-h-0 min-w-0 w-full');
    expect(split).not.toMatch(/class="split-view[^"]*\b(?:absolute|m[xytb]?-|p[xytb]?-)/);
    expect(split).toContain("pointer-events-none");
    expect(split).toContain('style={bothOpen ?');
    expect(pane).toContain('class="relative h-full min-h-0 min-w-0 w-full"');

    const styles = [
      'src/styles/global.css', 'src/styles/desktop-glass.css', 'src/styles/app-text-scale.css',
      'src/styles/linux.css', ...readdirSync(join(ROOT, 'src/styles/themes'))
        .filter((name) => name.endsWith('.css')).map((name) => `src/styles/themes/${name}`),
    ];
    for (const file of styles) {
      const css = read(file);
      expect(css, file).not.toMatch(/#conversation-slot\s*>/);
    }
    const desktop = read('src/styles/desktop-glass.css');
    expect(desktop).toContain('#conversation-slot)');
    expect(read('src/styles/app-text-scale.css')).toContain('html #conversation-slot textarea');
  });
});
