import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const pane = readFileSync(
  new URL('../../src/components/whatsapp/ChatListPane.svelte', import.meta.url),
  'utf8',
);

describe('fila de filtros de Chats', () => {
  test('no recorta sombras y conserva el grupo accesible', () => {
    const start = pane.indexOf('aria-label="Filtrar conversaciones"');
    expect(start).toBeGreaterThan(-1);
    const row = pane.slice(Math.max(0, start - 500), start + 500);
    expect(row).not.toContain('overflow-hidden');
    expect(row).toContain('overflow-x-auto');
    expect(row).toContain('overflow-y-hidden');
    expect(row).toContain('role="group"');
    expect(row).toContain('-mx-gutter-md');
    expect(row).toContain('px-gutter-md');
    expect(row).toContain('-my-gutter-sm');
    expect(row).toContain('py-gutter-sm');
  });

  test('oculta la barra y activa scroll-snap para anchos estrechos', () => {
    const start = pane.indexOf('aria-label="Filtrar conversaciones"');
    const row = pane.slice(Math.max(0, start - 500), start + 700);
    expect(row).toContain('snap-x');
    expect(row).toContain('snap-proximity');
    expect(row).toContain('scroll-px-gutter-md');
    expect(row).toContain('[scrollbar-width:none]');
    expect(row).toContain('[&::-webkit-scrollbar]:hidden');
    expect(row).toContain('snap-start');
    expect(row).toContain('aria-pressed={filter === item.id}');
  });

  test('mantiene foco visible por teclado en las cápsulas', () => {
    expect(pane).toContain('focus-visible:outline-2');
    expect(pane).toContain('focus-visible:outline-offset-2');
    expect(pane).toContain('focus-visible:outline-primary');
  });
});
