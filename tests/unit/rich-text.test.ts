import { describe, expect, test } from 'bun:test';
import { parseRichText, safeHref } from '../../src/scripts/rich-text';

describe('RichText parser seguro', () => {
  test('texto plano y marcas de WhatsApp', () => {
    expect(parseRichText('hola')).toEqual([
      { type: 'text', text: 'hola' },
    ]);
    const nodes = parseRichText('*negrita* _cursiva_ ~tachado~ `mono`');
    expect(nodes.find((node) => node.text === 'negrita')?.bold).toBe(true);
    expect(nodes.find((node) => node.text === 'cursiva')?.italic).toBe(true);
    expect(nodes.find((node) => node.text === 'tachado')?.strike).toBe(true);
    expect(nodes.find((node) => node.text === 'mono')?.mono).toBe(true);
    const nested = parseRichText('*negrita _y cursiva_*');
    expect(nested).toEqual([
      { type: 'text', text: 'negrita ', bold: true },
      { type: 'text', text: 'y cursiva', bold: true, italic: true },
    ]);
  });

  test('detecta http/https, recorta puntuación y conserva marcas', () => {
    const nodes = parseRichText('Mira https://example.com/a?b=1, y http://test.org.');
    expect(nodes.filter((node) => node.type === 'link')).toEqual([
      { type: 'link', text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { type: 'link', text: 'http://test.org', href: 'http://test.org' },
    ]);
    expect(nodes.some((node) => node.text === ',')).toBe(true);
    const bold = parseRichText('*https://example.com*');
    expect(bold[0]).toMatchObject({
      type: 'link',
      href: 'https://example.com',
      bold: true,
    });
  });

  test('no convierte en enlace esquemas peligrosos ni interpreta HTML', () => {
    const nodes = parseRichText('<script>alert(1)</script> javascript:alert(1) data:text/html,x');
    expect(nodes.every((node) => node.type === 'text')).toBe(true);
    expect(nodes.map((node) => node.text).join('')).toBe(
      '<script>alert(1)</script> javascript:alert(1) data:text/html,x',
    );
    expect(parseRichText('<img src=x onerror=alert(1)>').every((node) => node.type === 'text'))
      .toBe(true);
    const url = parseRichText('https://example.com/a_b_c');
    expect(url).toEqual([
      { type: 'link', text: 'https://example.com/a_b_c', href: 'https://example.com/a_b_c' },
    ]);
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,hola')).toBeNull();
    expect(safeHref('https://ok.example')).toBe('https://ok.example');
  });
});
