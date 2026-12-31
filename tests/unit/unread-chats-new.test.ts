import { expect, test } from 'bun:test';
import type { Chat } from '../../src/types/wa';
import { unreadTotalFor, unreadTotalOfSection } from '../../src/scripts/chats-logic';
test('los totales cuentan chats con no leídos', () => {
  const chats = [{ unread: 62, muted: false }, { unread: 3, muted: false }, { unread: 5, muted: true }] as Chat[];
  expect(unreadTotalFor(chats)).toBe(2);
  expect(unreadTotalOfSection(chats)).toBe(2);
});
