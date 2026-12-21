import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../src/styles/global.css', import.meta.url), 'utf8');
const composerMenu = readFileSync(
  new URL('../../src/components/whatsapp/conversation/ComposerMenu.svelte', import.meta.url),
  'utf8',
);
const emojiPicker = readFileSync(
  new URL('../../src/components/whatsapp/conversation/EmojiPicker.svelte', import.meta.url),
  'utf8',
);

describe('superficie densa de menús de cristal', () => {
  test('todas las variantes de --glass-menu-o son >= 96%', () => {
    const values = [...css.matchAll(/--glass-menu-o:\s*(\d+)%/g)].map((m) => Number(m[1]));
    expect(values.length).toBeGreaterThanOrEqual(4);
    for (const value of values) expect(value).toBeGreaterThanOrEqual(96);
  });

  test('.glass-menu aplica desenfoque real con prefijo WebKit', () => {
    const rule = css.slice(css.indexOf('.glass-menu {'), css.indexOf('.glass-card {'));
    expect(rule).toContain('-webkit-backdrop-filter: blur(var(--glass-blur-menu))');
    expect(rule).toContain('backdrop-filter: blur(var(--glass-blur-menu))');
  });

  test('los popovers del compositor salen del form con backdrop-filter', () => {
    for (const source of [composerMenu, emojiPicker]) {
      expect(source).toContain('document.body.appendChild(node)');
      expect(source).toContain('glass-menu fixed');
      expect(source).not.toContain('absolute bottom-full');
    }
  });
});
