/** SPLIT_WRITE = true: el panel derecho escribe y no ofrece «Escribir aquí». */
import { afterEach, describe, expect, test } from 'bun:test';
import { bus, chat, composer, reset, sent, setPlatform, split, wait } from '../two-panes-ui/panes';

const { createQuickReplyComposer } = await import('../../../src/scripts/quick-replies-composer.svelte');
const { clearQuickRepliesCache } = await import('../../../src/scripts/quick-replies-store');

afterEach(async () => { setPlatform('macos'); await reset(); });

describe('SPLIT_WRITE activado', () => {
  test('el panel derecho tiene cuadro, envía a su chat y nadie ofrece «Escribir aquí»', async () => {
    const { left, right } = await split();
    expect(right.props('Composer')?.chatJid).toBe('b');
    expect(left.props('Composer')?.chatJid).toBe('a');
    expect(right.props('MessageList').readOnly).toBe(false);
    composer(right).onsend('desde el derecho');
    await wait();
    expect(sent('wa_send_text').map((i) => i.args.params.chat_jid)).toEqual(['b']);
    for (const panel of [left, right]) {
      expect(panel.shown('button').filter((n) => n.get('aria-label') === 'Escribir aquí')).toHaveLength(0);
    }
  });

  test('las frases rápidas usan el nombre del chat de su cuadro, no el del panel activo', async () => {
    clearQuickRepliesCache();
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    let text = '/saludo';
    const repo = {
      async list() { return [{ id: 'x', shortcut: 'saludo', text: 'Hola {nombre}' }]; },
      async save(params: { id?: string; shortcut: string; text: string }) {
        return { id: params.id ?? 'x', shortcut: params.shortcut, text: params.text };
      },
      async remove() {},
      async order() {},
    };
    const quick = createQuickReplyComposer({
      getText: () => text, setText: (value) => { text = value; }, editing: () => false,
      getArea: () => null, repository: repo, chatJid: 'a', insertNative: () => false,
    });
    await wait(10);
    quick.input(null);
    expect(quick.open).toBe(true);
    quick.choose(0);
    expect(text).toContain('Chat a');
    expect(text).not.toContain('Chat b');
    quick.destroy();
    clearQuickRepliesCache();
    await reset();
  });

  test('el activo se anuncia al lector de pantalla sin etiqueta visible y sigue al foco', async () => {
    const { left, right } = await split();
    const label = (p: typeof left) => String(p.nodes[0]!.get('aria-label'));
    const badge = (p: typeof left) => p.shown('span').filter((n) => n.get('data-active-panel') === 'true').length;
    expect([badge(left), badge(right)]).toEqual([0, 0]);
    expect(label(right)).toContain('panel activo');
    expect(label(left)).not.toContain('panel activo');
    expect(left.nodes.find((n) => n.tag === 'main')!.get('data-active-panel')).toBe('false');
    expect(right.nodes.find((n) => n.tag === 'main')!.get('data-active-panel')).toBe('true');
    const root = left.nodes[0]!;
    root.get('onpointerdowncapture')({});
    await wait();
    expect(bus.activePanel()).toBe('left');
    expect([badge(left), badge(right)]).toEqual([0, 0]);
    expect(label(left)).toContain('panel activo');
    expect(label(right)).not.toContain('panel activo');
    expect(left.nodes.find((n) => n.tag === 'main')!.get('data-active-panel')).toBe('true');
    expect(right.nodes.find((n) => n.tag === 'main')!.get('data-active-panel')).toBe('false');
  });
});
