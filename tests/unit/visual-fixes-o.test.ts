import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { ICONS } from '../../src/lib/icons';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('TAREA O: ajustes visuales de listas, menús, destacados, estados y galería', () => {
  test('el menú «…» de chats deja Archivados y ya no duplica Canales ni Comunidades', () => {
    const pane = read('src/components/whatsapp/ChatListPane.svelte');
    const start = pane.indexOf('aria-label="Más opciones"');
    const end = pane.indexOf('store.archivedChats.length', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = pane.slice(start, end);
    for (const icon of ['archive']) {
      expect(block).toContain(`name="${icon}"`);
    }
    expect(block).not.toContain('campaign');
    expect(block).not.toContain('groups');
    expect((block.match(/h-\[18px\] w-\[18px\]/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect((block.match(/flex items-center gap-gutter-sm/g) ?? []).length).toBeGreaterThanOrEqual(1);
  });

  test('el menú «+» muestra iconos por tipo y conserva el portal a body', () => {
    const menu = read('src/components/whatsapp/conversation/ComposerMenu.svelte');
    for (const icon of [
      "image: 'image'",
      "video: 'movie'",
      "document: 'description'",
      "audio: 'music_note'",
    ]) {
      expect(menu).toContain(icon);
    }
    expect(menu).toContain('document.body.appendChild(node)');
    expect(menu).toContain('glass-menu fixed');
    expect(menu).toContain('KIND_ICON[item.kind]');
  });

  test('Destacados usa estrella rellena y agrupa los metadatos del documento', () => {
    const card = read('src/components/whatsapp/starred/StarredCard.svelte');
    const view = read('src/components/whatsapp/starred/StarredView.svelte');
    expect(card).toContain('name="star_fill"');
    expect(view).toContain('name="star_fill"');
    expect(card).not.toContain('name="star"');
    expect(card.indexOf('{docMeta}')).toBeGreaterThan(card.indexOf('{text}</span>'));
    expect(card).not.toContain('glass-button');
    expect(existsSync(new URL('../../src/assets/icons/star_fill.svg', import.meta.url))).toBe(true);
    expect(ICONS.star_fill).toContain('<svg');
    expect(read('src/assets/icons/LICENSE.md')).toContain('`star_fill.svg`');
  });

  test('Estados refuerza los segmentos inactivos y usa anillo gris neutro en vistos', () => {
    const viewer = read('src/components/whatsapp/status/StatusViewer.svelte');
    const row = read('src/components/whatsapp/status/StatusRow.svelte');
    const bars = viewer.slice(viewer.indexOf('{#each Array(total)'), viewer.indexOf('</header>'));
    expect(bars).toContain('border-outline/70');
    expect(bars).toContain('bg-on-surface/40');
    expect(bars).not.toContain('border-glass-specular/60');
    expect(bars).not.toContain('bg-surface-container-lowest/70');
    expect(row).toContain("'bg-neutral-500'");
    expect(row).not.toContain("'bg-outline-variant'");
  });

  test('Galería muestra icono y etiqueta de reserva en lugar de un rectángulo vacío', () => {
    const card = read('src/components/whatsapp/gallery/GalleryCard.svelte');
    expect(card).not.toContain('bg-secondary-container/60');
    expect(card).toContain("icon: 'link', label: 'Enlace'");
    expect(card).toContain("icon: 'description', label: 'Documento'");
    expect(card).toContain('{fallback.icon}');
    expect(card).toContain('{fallback.label}');
  });
});
