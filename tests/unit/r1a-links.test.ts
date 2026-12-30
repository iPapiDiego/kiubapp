import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('A2 · tarjeta de enlace y burbuja', () => {
  test('la tarjeta usa una superficie del tema, no el gris opaco fijo', () => {
    const card = read('src/components/whatsapp/conversation/LinkCard.svelte');
    expect(card).not.toContain('bg-surface-container-high');
    expect(card).toContain('.link-card');
    expect(card).toMatch(/\.link-card\s*\{[^}]*background-color:\s*color-mix\(in srgb,\s*var\(--color-primary\)/);
    expect(card).not.toContain('bg-surface-container-highest');
  });

  test('Cristal puro pinta la tarjeta con el mismo cristal que la cita', () => {
    const theme = read('src/styles/themes/cristal-puro.css');
    expect(theme).toMatch(/\.link-card\s*\{[^}]*background-color:\s*var\(--cp-10\)/);
  });

  test('la burbuja con enlace limita también su contenedor y la cápsula mide la burbuja real', () => {
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    const runtime = read('src/scripts/message-bubble-runtime.svelte.ts');
    expect(bubble).toContain('bind:this={bubbleEl}');
    expect(bubble).toContain('bubbleEl: () => bubbleEl');
    expect(bubble).toMatch(/<div bind:this=\{innerEl\} class="relative flex max-w-\[72%\] items-end gap-gutter-sm[^"]*\{linkWrapClass\}/);
    expect(bubble).toContain('anchor={bubbleEl}');
    expect(runtime).toContain('bubbleEl: () => HTMLDivElement | null;');
    expect(runtime).toContain('const bubble = bubbleEl.getBoundingClientRect();');
    expect(runtime).toContain('const origin = inner.getBoundingClientRect();');
  });
});
