import { describe, expect, test } from 'bun:test';
import { validPin } from '../../src/scripts/pin';
import { shortcutSection } from '../../src/scripts/shortcuts';

describe('PIN local', () => {
  test('admite únicamente entre cuatro y ocho dígitos ASCII', () => {
    for (const pin of ['1234', '12345678']) expect(validPin(pin)).toBe(true);
    for (const pin of ['123', '123456789', '１２３４', '12a4']) expect(validPin(pin)).toBe(false);
  });
});
describe('atajos del shell', () => {
  const key = (key: string, metaKey = false, ctrlKey = false, shiftKey = false) => ({ key, metaKey, ctrlKey, shiftKey, altKey: false });
  test('usa la tecla nativa de cada plataforma', () => {
    expect(shortcutSection(key('1', true), 'macos')).toBe('chats');
    expect(shortcutSection(key('6', false, true), 'linux')).toBe('starred');
    expect(shortcutSection(key(',', false, true), 'linux')).toBe('settings');
    expect(shortcutSection(key('1', false, true), 'macos')).toBeNull();
    expect(shortcutSection(key('1', true, false, true), 'macos')).toBeNull();
  });
});
