import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  ACRYLIC_MATERIAL, GLASS_MATERIALS, glassMaterialNote, parseGlassMaterial,
} from '../../src/scripts/glass-preferences';

const css = readFileSync('src/styles/desktop-glass.css', 'utf8');
const card = readFileSync('src/components/whatsapp/settings/SettingsAppearance.astro', 'utf8');

test('Acrílico reutiliza «hud» y respeta las preferencias guardadas', () => {
  expect(ACRYLIC_MATERIAL).toBe('hud');
  expect(GLASS_MATERIALS.find(([id]) => id === 'hud')?.[1]).toBe('Acrílico');
  for (const [id] of GLASS_MATERIALS) expect(parseGlassMaterial(id)).toBe(id);
});

test('Acrílico es la primera opción y el valor por defecto de los temas de cristal', () => {
  const select = card.slice(card.indexOf('id="glass-material"'));
  expect(select.indexOf('<option value={ACRYLIC_MATERIAL}>')).toBeLessThan(select.indexOf('value="auto"'));
  expect(css).toContain('--window-material: hud;');
});

test('cada efecto explica lo que se ve detrás', () => {
  expect(glassMaterialNote('hud')).toContain('desenfocado');
  expect(glassMaterialNote('none')).toContain('nítido');
  expect(glassMaterialNote('popover')).toContain('avanzado');
});

test('en macOS la ventana no dibuja una segunda esquina', () => {
  expect(css).toMatch(/\.platform-macos:root:root \.glass-window \{\s*border: 0;\s*border-radius: 0;\s*box-shadow: none;/);
});
