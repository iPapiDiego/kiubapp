import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cornerWidth, DRAG_HEIGHT, isDragSurface } from '../../src/scripts/linux-titlebar';

const element = (over: { control?: boolean; text?: string } = {}): Element => ({
  closest: () => (over.control ? {} : null),
  childNodes: over.text === undefined ? [{ nodeType: 1 }] : [{ nodeType: 3, textContent: over.text }],
}) as unknown as Element;

describe('barra integrada sin franja', () => {
  test('solo los huecos vacíos de arriba mueven la ventana', () => {
    expect(isDragSurface(element(), 10)).toBe(true);
    expect(isDragSurface(element({ text: '  \n ' }), 10)).toBe(true);
    expect(isDragSurface(element({ control: true }), 10)).toBe(false);
    expect(isDragSurface(element({ text: 'Chats' }), 10)).toBe(false);
    expect(isDragSurface(element(), DRAG_HEIGHT)).toBe(false);
  });

  test('el hueco reservado sigue a los botones que haya a la derecha', () => {
    expect([cornerWidth(3), cornerWidth(1), cornerWidth(0)]).toEqual([110, 46, 0]);
  });

  test('la barra no ocupa sitio: sin relleno en el cuerpo ni velo propio', () => {
    const css = readFileSync(new URL('../../src/styles/linux.css', import.meta.url), 'utf8');
    expect(css).not.toContain('padding-top: var(--linux-titlebar)');
    expect(css).not.toContain('#linux-titlebar.glass-window');
    const source = readFileSync(new URL('../../src/scripts/linux-titlebar.ts', import.meta.url), 'utf8');
    expect(source).not.toContain("className = 'glass-window'");
  });
});
