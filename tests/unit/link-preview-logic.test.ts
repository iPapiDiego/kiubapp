import { describe, expect, test } from 'bun:test';
import { firstLink, linkCardLayout } from '../../src/scripts/link-preview-logic';

describe('firstLink', () => {
  test('encuentra un enlace http o https dentro del texto', () => {
    expect(firstLink('https://example.com')).toBe('https://example.com');
    expect(firstLink('mira http://example.com/a?b=1&c=2#d hoy')).toBe('http://example.com/a?b=1&c=2#d');
    expect(firstLink('línea\nhttps://example.com/ñ\nfin')).toBe('https://example.com/ñ');
    expect(firstLink('HTTPS://Example.com/A')).toBe('HTTPS://Example.com/A');
  });

  test('devuelve el primero cuando hay varios', () => {
    expect(firstLink('https://uno.test y https://dos.test')).toBe('https://uno.test');
  });

  test('deja fuera la puntuación y los signos que rodean al enlace', () => {
    for (const text of [
      'Ve a https://example.com/a.',
      '¿Viste https://example.com/a?',
      '(https://example.com/a)',
      '"https://example.com/a"',
      '<https://example.com/a>',
      'https://example.com/a, y más',
    ]) {
      expect(firstLink(text)).toBe('https://example.com/a');
    }
  });

  test('sin enlace http(s) devuelve null', () => {
    for (const text of [
      '',
      'hola',
      'example.com',
      'www.example.com',
      'ftp://example.com',
      'javascript:alert(1)',
      'file:///etc/hosts',
      'https://',
      'http:// example.com',
    ]) {
      expect(firstLink(text)).toBeNull();
    }
  });
});

describe('linkCardLayout', () => {
  test('tarjeta grande con una imagen de calidad', () => {
    expect(linkCardLayout(1200, 630)).toBe('large');
    expect(linkCardLayout(1920, 1080)).toBe('large');
  });

  test('compacta sin imagen, con icono pequeño o con medidas inválidas', () => {
    for (const [width, height] of [
      [0, 0],
      [64, 64],
      [100, 100],
      [1200, 0],
      [0, 630],
      [-1200, -630],
      [Number.NaN, 630],
    ] as const) {
      expect(linkCardLayout(width, height)).toBe('compact');
    }
  });
});
