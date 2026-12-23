import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const THEMES = ['macos', 'cristal-oscuro', 'grafito-oscuro', 'oled', 'cristal-puro'];

// Fuera de macOS la ventana es opaca y tiene el marco del sistema: ni radio,
// ni sombra, ni desenfoque propios.
test.each(THEMES)('%s no redondea ni desenfoca la ventana', (id) => {
  const css = readFileSync(join(import.meta.dir, '../../src/styles/themes', `${id}.css`), 'utf8');
  const rules = [...css.matchAll(/([^{}]*\.glass-window)\s*\{([^}]*)\}/g)];
  expect(rules.length).toBeGreaterThan(0);
  for (const [, , body] of rules) {
    expect(body).not.toMatch(/border-radius|box-shadow|backdrop-filter/);
  }
});
