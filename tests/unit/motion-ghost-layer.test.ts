import { expect, test } from 'bun:test';

const css = await Bun.file(new URL('../../src/styles/motion-shell.css', import.meta.url)).text();
const rule = (selector: string): string => {
  const start = css.indexOf(`\n${selector} {`);
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
};

// En WKWebView, un fondo deslizante con z-index negativo, animado a la vez que la entrada
// de sección, oscurecía toda la ventana unos 200 ms en los temas de cristal.
test('el fondo deslizante no se pinta en una capa negativa', () => {
  expect(rule('.motion-ghost')).toContain('z-index: 0;');
  expect(css).not.toMatch(/z-index:\s*-/);
});

test('los botones quedan por encima del fondo deslizante', () => {
  const buttons = rule('.motion-glide-host :is(.rail-item, .glass-chip)');
  expect(buttons).toContain('position: relative;');
  expect(buttons).toContain('z-index: 1;');
});
