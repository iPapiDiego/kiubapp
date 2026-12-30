import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function walk(dir: string, extensions: string[]): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, dir))) {
    const rel = join(dir, entry);
    const stat = statSync(join(root, rel));
    if (stat.isDirectory()) out.push(...walk(rel, extensions));
    else if (extensions.some((ext) => entry.endsWith(ext))) out.push(rel);
  }
  return out;
}

const SYSTEM_STACK =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Ubuntu", "Cantarell", sans-serif';

describe('tipografía unificada del sistema', () => {
  test('un único token --font-app y todos los alias apuntan a él', () => {
    const css = expandedGlobalCss();
    const theme = css.slice(css.indexOf('@theme static'), css.indexOf('}\n\n@layer base'));
    expect(theme).toContain(`--font-app: ${SYSTEM_STACK};`);
    for (const token of [
      '--font-display',
      '--font-headline',
      '--font-title',
      '--font-body',
      '--font-label',
      '--font-sans',
      '--font-mono',
    ]) {
      expect(theme).toContain(`${token}: var(--font-app);`);
    }
    expect(theme).not.toContain('ui-monospace');
    expect(theme).not.toContain('SF Mono');
    expect(theme).not.toContain('Ubuntu Mono');
    expect(css).toContain('font-family: var(--font-app);');
    expect(css).toMatch(/button,\s*input,\s*textarea,\s*select\s*\{\s*font:\s*inherit;/);
    expect(css).toMatch(/html,\s*body\s*\{\s*font-family:\s*var\(--font-app\);/);
  });

  test('sin fuentes descargadas ni @font-face en estilos, vistas o carga pública', () => {
    const files = [
      'src/styles/global.css',
      ...walk('src/styles', ['.css']),
      ...walk('src/components', ['.astro', '.svelte', '.css']),
      ...walk('public', ['.css', '.html', '.js']),
    ];
    for (const file of files) {
      const source = read(file);
      expect(source, `${file} contiene @font-face`).not.toMatch(/@font-face/i);
      expect(source, `${file} carga fuentes remotas`).not.toMatch(
        /fonts\.(googleapis|gstatic)\.com|@import\s+(url\()?\s*['"]https?:/i,
      );
    }
  });

  test('ningún componente usa font-mono/font-serif ni familias distintas', () => {
    const components = walk('src/components', ['.astro', '.svelte', '.css']);
    for (const file of components) {
      const source = read(file);
      expect(source, `${relative(root, file)} usa font-mono/font-serif`).not.toMatch(
        /\bfont-(mono|serif)\b/,
      );
      for (const match of source.matchAll(/font-family\s*:\s*([^;"'}`]+)/g)) {
        const value = match[1].trim();
        expect(['inherit', 'var(--font-app)']).toContain(value);
      }
      expect(source, `${relative(root, file)} define una familia literal`).not.toMatch(
        /font-family\s*:\s*["'](?!var\()/,
      );
    }
    for (const file of walk('src/scripts', ['.ts'])) {
      const source = read(file);
      expect(source, `${relative(root, file)} usa font-mono/font-serif`).not.toMatch(
        /\bfont-(mono|serif)\b/,
      );
    }
  });

  test('horas, contadores y duraciones usan tabular-nums en la fuente común', () => {
    for (const file of [
      'src/components/whatsapp/conversation/AudioMedia.svelte',
      'src/components/whatsapp/conversation/VoiceRecorder.svelte',
      'src/components/whatsapp/status/StatusComposer.svelte',
      'src/components/whatsapp/gallery/GalleryDocCard.svelte',
      'src/components/whatsapp/LinkDevice.astro',
      'src/scripts/settings.ts',
    ]) {
      const source = read(file);
      expect(source).toContain('tabular-nums');
      expect(source).not.toContain('font-mono');
    }
    expect(read('src/components/whatsapp/conversation/RichText.svelte')).not.toContain('font-mono');
  });
});
