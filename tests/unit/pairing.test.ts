import { describe, expect, test } from 'bun:test';
import {
  formatCountdown,
  formatPairCode,
  normalizePhone,
  validPhone,
} from '../../src/scripts/pairing';

describe('vinculación por teléfono', () => {
  test('normaliza espacios y guiones y exige entre 8 y 15 dígitos', () => {
    expect(normalizePhone('+34 612 345 678')).toBe('34612345678');
    expect(normalizePhone('+34-612-345-678')).toBe('34612345678');
    expect(normalizePhone(' 12345678 ')).toBe('12345678');
    expect(normalizePhone('+123456789012345')).toBe('123456789012345');
    expect(validPhone('612 345 678')).toBe(true);
  });

  test('rechaza números cortos, largos o con caracteres no válidos', () => {
    const invalid = [
      '1234567',
      '+1234567890123456',
      'abcd12345678',
      '+34 612 34a 678',
      '3461234+5678',
      '',
    ];
    for (const value of invalid) {
      expect(normalizePhone(value)).toBeNull();
      expect(validPhone(value)).toBe(false);
    }
  });
});

describe('código de vinculación', () => {
  test('formatea el código como XXXX-XXXX', () => {
    expect(formatPairCode('abcd1234')).toBe('ABCD-1234');
    expect(formatPairCode('ABCD-1234')).toBe('ABCD-1234');
    expect(formatPairCode('ab12')).toBe('AB12');
    expect(formatPairCode('')).toBe('');
  });
});

describe('cuenta atrás del QR', () => {
  test('formatea segundos como m:ss sin valores negativos', () => {
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(5)).toBe('0:05');
    expect(formatCountdown(65)).toBe('1:05');
    expect(formatCountdown(-4)).toBe('0:00');
    expect(formatCountdown(Number.NaN)).toBe('0:00');
  });
});
