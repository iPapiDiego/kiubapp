import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { estimateMessageHeight } from '../../src/scripts/conversation-height';
import { viewerImageSize } from '../../src/scripts/conversation-viewer';
import { cycleFocusIndex, nextMenuIndex } from '../../src/scripts/menu-navigation';
import { searchStatusText } from '../../src/scripts/conversation-search';
import type { Message } from '../../src/types/wa';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function photo(caption: string): Message {
  return {
    id: 'p1',
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 1,
    kind: 'image',
    text: null,
    caption,
    media: {
      mime: 'image/jpeg',
      size: 1200,
      duration_s: 0,
      file_name: 'foto.jpg',
      has_thumb: true,
      width: 800,
      height: 600,
    },
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
  };
}

describe('visor de imagen: foco, trampa de Tab y tamaño', () => {
  test('el tamaño crece hasta la caja de la burbuja y las grandes caben en 80vw×70vh', () => {
    const small = viewerImageSize(113, 150, 270, 360, 1200, 800);
    expect(small).toEqual({ width: 271, height: 360 });

    const large = viewerImageSize(4000, 3000, 330, 248, 1200, 800);
    expect(large?.width).toBeLessThanOrEqual(960);
    expect(large?.height).toBeLessThanOrEqual(560);
    expect(large?.height).toBe(560);
    expect(large!.width / large!.height).toBeCloseTo(4000 / 3000, 2);

    const medium = viewerImageSize(600, 400, 330, 248, 1200, 800);
    expect(medium).toEqual({ width: 600, height: 400 });
    expect(viewerImageSize(0, 100, 10, 10, 1000, 1000)).toBeNull();
    expect(viewerImageSize(Number.NaN, 100, 10, 10, 1000, 1000)).toBeNull();
  });

  test('el ciclo de Tab no sale del diálogo', () => {
    expect(cycleFocusIndex(0, 3, false)).toBe(1);
    expect(cycleFocusIndex(2, 3, false)).toBe(0);
    expect(cycleFocusIndex(0, 3, true)).toBe(2);
    expect(cycleFocusIndex(1, 3, true)).toBe(0);
    expect(cycleFocusIndex(-1, 3, false)).toBe(0);
    expect(cycleFocusIndex(-1, 3, true)).toBe(2);
    expect(cycleFocusIndex(0, 0, false)).toBeNull();
    expect(cycleFocusIndex(0, 1, false)).toBe(0);
    expect(cycleFocusIndex(0, 1, true)).toBe(0);
  });

  test('MediaViewer usa $effect con tick, atrapa Tab/Esc y devuelve el foco al abridor', () => {
    const viewer = read('src/components/whatsapp/conversation/MediaViewer.svelte');
    expect(viewer).not.toContain('onMount');
    expect(viewer).not.toContain('closeButton?.focus();');
    expect(viewer).toContain('$effect(() => {');
    expect(viewer).toContain('tick().then');
    expect(viewer).toContain('cycleFocusIndex');
    expect(viewer).toContain("event.key !== 'Tab'");
    expect(viewer).toContain("event.key === 'Escape'");
    expect(viewer).toContain('closeViewer()');
    expect(viewer).toContain('document.activeElement');
    expect(viewer).toContain('opener');
    expect(viewer).toContain('target.focus({ preventScroll: true })');
    expect(viewer).toContain('aria-modal="true"');
    expect(viewer).toContain('tabindex="-1"');
    expect(viewer).toContain('viewerImageSize');
    expect(viewer).toContain('naturalWidth');
    expect(viewer).toContain('naturalHeight');
    const media = read('src/scripts/conversation-media-state.svelte.ts');
    expect(media).toContain('minWidth');
    expect(media).toContain('minHeight');
    const image = read('src/components/whatsapp/conversation/ImageMedia.svelte');
    expect(image).toContain('openViewer(source, alt, { width: box.width, height: box.height })');
  });
});

describe('menú «Adjuntar archivo» con teclado', () => {
  test('navegación de menú: flechas, Inicio y Fin', () => {
    expect(nextMenuIndex('ArrowDown', -1, 4)).toBe(0);
    expect(nextMenuIndex('ArrowDown', 3, 4)).toBe(0);
    expect(nextMenuIndex('ArrowUp', -1, 4)).toBe(3);
    expect(nextMenuIndex('Home', 2, 4)).toBe(0);
    expect(nextMenuIndex('End', 0, 4)).toBe(3);
  });

  test('ComposerMenu enfoca la primera opción activa, cierra con Tab/Esc y Composer restaura el foco', () => {
    const menu = read('src/components/whatsapp/conversation/ComposerMenu.svelte');
    expect(menu).toContain("import { nextMenuIndex } from '../../../scripts/menu-navigation'");
    expect(menu).toContain('role="menuitem"');
    expect(menu).toContain('[role="menuitem"]:not(:disabled)');
    expect(menu).toContain('(items[0] ?? menuEl)?.focus({ preventScroll: true })');
    expect(menu).toContain('nextMenuIndex(event.key, current, items.length)');
    expect(menu).toContain("if (event.key === 'Tab')");
    expect(menu).toContain('onclose(false)');
    expect(menu).toContain("if (event.key === 'Escape')");
    expect(menu).toContain('onclose(true)');
    expect(menu).toContain('role="menu"');
    expect(menu).toContain('tabindex="-1"');
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain('let attachButton = $state<HTMLButtonElement | null>(null)');
    expect(composer).toContain('bind:this={attachButton}');
    expect(composer).toContain('function closeMediaMenu(restoreFocus = false): void');
    expect(composer).toContain('attachButton?.focus({ preventScroll: true })');
    expect(composer).toContain('onclose={closeMediaMenu}');
    expect(composer).toContain('aria-haspopup="menu"');
  });
});

describe('contador de búsqueda y pestañas de emojis', () => {
  test('antes de moverse muestra el recuento; al moverse, la posición', () => {
    expect(searchStatusText(0, -1, false)).toBe('');
    expect(searchStatusText(1, -1, false)).toBe('1 resultado');
    expect(searchStatusText(4, -1, false)).toBe('4 resultados');
    expect(searchStatusText(20, -1, true)).toBe('20+ resultados');
    expect(searchStatusText(1, 0, false)).toBe('1 de 1');
    expect(searchStatusText(4, 0, false)).toBe('1 de 4');
    expect(searchStatusText(4, 3, false)).toBe('4 de 4');
    expect(searchStatusText(20, 0, true)).toBe('1 de 20+');
    expect(searchStatusText(Number.NaN, 0, false)).toBe('');
  });

  test('ConversationSearch usa el contador y conserva Intro hacia el más reciente', () => {
    const component = read('src/components/whatsapp/conversation/ConversationSearch.svelte');
    expect(component).toContain('searchStatusText(view.results.length, view.index, Boolean(view.cursor))');
    expect(component).toContain("event.key === 'Enter' && event.target === input");
    expect(component).toContain('search.move(event.shiftKey ? -1 : 1)');
    expect(component).not.toContain('`0 de ');
  });

  test('las pestañas de EmojiPicker usan iconos locales con aria-label, no emojis', () => {
    const picker = read('src/components/whatsapp/conversation/EmojiPicker.svelte');
    expect(picker).toContain("import Icon from '../../ui/Icon.svelte'");
    for (const icon of ["icon: 'mood'", "icon: 'thumb_up'", "icon: 'lightbulb'", "icon: 'favorite'"]) {
      expect(picker).toContain(icon);
    }
    expect(picker).not.toContain("label: '😀'");
    expect(picker).not.toContain("label: '👍'");
    expect(picker).not.toContain("label: '📷'");
    expect(picker).not.toContain("label: '❤️'");
    expect(picker).toContain('aria-label={category.title}');
    expect(picker).toContain('<Icon name={category.icon} class="h-[18px] w-[18px]" />');
  });
});

describe('pie de foto de varias líneas', () => {
  test('la meta se envuelve al final y la estimación suma la fila de hora', () => {
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(bubble).toContain('flex-wrap items-end justify-start');
    expect(bubble).toContain("{@render meta('ms-auto')}");
    const short = estimateMessageHeight(photo('Hola'), { width: 800, inlineMeta: true });
    const long = estimateMessageHeight(
      photo('Mira estas fotos de la cala y del desayuno de esta mañana con calma.'),
      { width: 800, inlineMeta: true },
    );
    expect(long).toBeGreaterThan(short + 20);
  });
});
