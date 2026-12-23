import { describe, expect, test } from 'bun:test';
import { initialsFor } from '../../src/scripts/chats-logic';

describe('iniciales de avatar con emojis y símbolos', () => {
  test('ignora emojis y no parte pares sustitutos', () => {
    expect(initialsFor('Casa 🏠')).toBe('CA');
    expect(initialsFor('🏠 Casa')).toBe('CA');
    expect(initialsFor('Ana 🏠 Gómez')).toBe('AG');
    expect(initialsFor('A🏠B')).toBe('AB');
    expect(initialsFor('👨‍👩‍👧')).toBe('?');
    expect(initialsFor('  🔒  ')).toBe('?');
    expect(initialsFor('')).toBe('?');
    expect(initialsFor('Sofía Martínez')).toBe('SM');
    expect(initialsFor('Familia')).toBe('FA');
    expect(initialsFor('123 456')).toBe('14');
  });
});
