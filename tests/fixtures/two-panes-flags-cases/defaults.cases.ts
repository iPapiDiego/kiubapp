import { describe, expect, test } from 'bun:test';
import { SPLIT_ENABLED, SPLIT_WRITE } from '../../../src/scripts/split-flags';

describe('interruptores de dos chats', () => {
  test('valores por defecto: «Abrir al lado» visible y escribir permitido', () => {
    expect(SPLIT_ENABLED).toBe(true);
    expect(SPLIT_WRITE).toBe(true);
  });
});
