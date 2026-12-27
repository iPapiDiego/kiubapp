import { expect, test } from 'bun:test';
import { firstLink, hasCompleteLinkHost } from '../../src/scripts/link-preview-logic';

test('no consulta el enlace hasta que el dominio tiene punto y no termina en punto', () => {
  for (const link of ['https://exam', 'https://exam.', 'http://servidor/ruta']) expect(hasCompleteLinkHost(link)).toBe(false);
  for (const link of ['https://example.com', 'https://example.com/ruta', 'http://sub.example.org:80/']) expect(hasCompleteLinkHost(link)).toBe(true);
  expect(firstLink('https://exam')).toBe('https://exam');
  const unfinished = 'https://example.com.';
  expect(hasCompleteLinkHost(firstLink(unfinished)!, unfinished)).toBe(false);
  expect(hasCompleteLinkHost('https://example.com./path')).toBe(false);
  expect(hasCompleteLinkHost('https://example.com/path', 'https://example.com/path.')).toBe(true);
});
