import { describe, expect, test } from 'bun:test';
import { customIconUrl, nameError } from '../../src/scripts/identity-logic';

describe('nombre e icono', () => {
  test('el nombre admite de 1 a 30 caracteres visibles', () => {
    expect(nameError('  Mi chat ')).toBeNull();
    expect(nameError('ñ'.repeat(30))).toBeNull();
    for (const bad of ['', '   ', 'x'.repeat(31), 'a\nb', 'a\u202eb']) expect(nameError(bad)).not.toBeNull();
  });

  test('el icono propio se muestra como data URL, admitida por la CSP', () => {
    expect(customIconUrl([137, 80, 78, 71])).toBe('data:image/png;base64,iVBORw==');
    expect(customIconUrl(null)).toBeNull();
  });
});
