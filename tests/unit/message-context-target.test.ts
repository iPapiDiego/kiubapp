import { describe, expect, test } from 'bun:test';
import { opensMessageMenu } from '../../src/scripts/message-context-target';

const read = (path: string) => Bun.file(new URL(`../../${path}`, import.meta.url)).text();
const at = (part: boolean, x = 40, y = 40) => ({
  clientX: x, clientY: y,
  target: { closest: (selector: string) => (part && selector === '[data-message-part]' ? {} : null) },
}) as unknown as MouseEvent;

describe('clic derecho en la conversación', () => {
  test('el hueco vacío de la fila no abre el menú; la burbuja y lo suyo, sí', () => {
    expect(opensMessageMenu(at(false))).toBe(false);
    expect(opensMessageMenu(at(true))).toBe(true);
  });

  test('la tecla de menú (sin coordenadas) sigue abriendo', () => {
    expect(opensMessageMenu(at(false, 0, 0))).toBe(true);
  });

  test('la fila filtra el objetivo y marca burbuja, cápsula y reacciones', async () => {
    const runtime = await read('src/scripts/message-bubble-runtime.svelte.ts');
    expect(runtime).toContain('!opensMessageMenu(event)');
    const bubble = await read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(bubble.match(/data-message-part/g)!.length).toBeGreaterThanOrEqual(2);
    const reactions = await read('src/components/whatsapp/conversation/ReactionBar.svelte');
    expect(reactions.match(/data-message-part/g)!.length).toBeGreaterThanOrEqual(2);
  });

  test('las capas de cierre de los emergentes también cierran con clic derecho', async () => {
    for (const file of ['MessageMenu', 'ComposerMenu', 'EmojiPicker', 'StickerPanel', 'ReactionBar']) {
      const source = await read(`src/components/whatsapp/conversation/${file}.svelte`);
      expect(source).toMatch(/aria-label="Cerrar[^"]*"[\s\S]{0,200}oncontextmenu=/);
    }
    expect(await read('src/components/whatsapp/ChatListPane.svelte')).toMatch(/aria-label="Cerrar menú"[\s\S]{0,200}oncontextmenu=/);
  });
});
