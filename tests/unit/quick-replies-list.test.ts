import { describe, expect, test } from 'bun:test';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import type { QuickReply } from '../../src/types/quick-replies';

Bun.plugin({
  name: 'svelte-ssr-quick-reply-list',
  setup(build) {
    build.onLoad({ filter: /QuickReplyList\.svelte$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const compiled = compile(source, { filename: path, generate: 'server' });
      return { contents: compiled.js.code, loader: 'js' };
    });
  },
});

const QuickReplyList = (await import('../../src/components/whatsapp/conversation/QuickReplyList.svelte')).default;
const source = await Bun.file('src/components/whatsapp/conversation/QuickReplyList.svelte').text();

const replies: QuickReply[] = [
  { id: 'a', shortcut: 'precio', text: 'Precio: 10 €\nIVA incluido' },
  { id: 'b', shortcut: 'horario', text: 'Lunes a viernes' },
];

function renderList(items: QuickReply[], activeIndex = 0): string {
  return render(QuickReplyList, {
    props: { id: 'frases-prueba', items, activeIndex, onchoose: () => {} },
  }).body;
}

describe('lista de frases rápidas en el compositor', () => {
  test('compila con Svelte y se anuncia como listbox de frases rápidas', () => {
    const compiled = compile(source, {
      filename: 'src/components/whatsapp/conversation/QuickReplyList.svelte',
      generate: 'client',
    });
    expect(compiled.js.code.length).toBeGreaterThan(0);
    const html = renderList(replies);
    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-label="Frases rápidas"');
    expect(html).toContain('id="frases-prueba-option-0"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-selected="false"');
  });

  test('muestra atajo, texto multilínea y marca todo con data-private', () => {
    const html = renderList(replies, 1);
    expect(html).toContain('/precio');
    expect(html).toContain('/horario');
    expect(html).toContain('Precio: 10 €');
    expect(html).toContain('Lunes a viernes');
    expect(html).toMatch(/<div[^>]*data-private[^>]*role="option"[^>]*>/);
    expect(html).toContain('aria-label="/precio: Precio: 10 €\nIVA incluido"');
  });

  test('escapa el contenido de las frases', () => {
    const html = renderList([{ id: 'x', shortcut: 'html', text: '<b>hola</b>' }]);
    expect(html).toContain('&lt;b>hola&lt;/b>');
    expect(html).not.toContain('<b>hola</b>');
  });
});
