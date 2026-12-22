import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

describe('columna de la conversación', () => {
  const styles = [
    'src/styles/global.css', 'src/styles/desktop-glass.css',
    ...readdirSync(join(root, 'src/styles/themes')).filter((f) => f.endsWith('.css')).map((f) => `src/styles/themes/${f}`),
  ];

  test('ningún estilo depende de los hijos directos de main', () => {
    const direct = /Conversación activa['"]\]\s*>/;
    expect(styles.filter((file) => direct.test(read(file)))).toEqual([]);
  });

  test('el margen de la cabecera apunta a su propia clase', () => {
    expect(read('src/components/whatsapp/conversation/ConversationPane.svelte')).toContain('class="conversation-top ');
    for (const theme of ['macos', 'cristal-puro', 'cristal-oscuro', 'grafito-oscuro', 'oled']) {
      expect(read(`src/styles/themes/${theme}.css`)).toContain('.conversation-top {');
    }
  });
});
