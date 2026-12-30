import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('T9b · cabeceras de Multimedia a una línea (#3)', () => {
  test('mes, documentos y contadores no se parten ni se solapan', () => {
    const panel = read('src/components/whatsapp/gallery/GalleryMediaPanel.svelte');
    const monthStart = panel.indexOf("{#if row.kind === 'month'}");
    const gridStart = panel.indexOf("{:else if row.kind === 'grid'}");
    const docsStart = panel.indexOf("{:else if row.kind === 'docs-header'}");
    expect(monthStart).toBeGreaterThan(-1);
    expect(gridStart).toBeGreaterThan(monthStart);
    expect(docsStart).toBeGreaterThan(gridStart);
    const month = panel.slice(monthStart, gridStart);
    const docs = panel.slice(docsStart, docsStart + 500);
    expect(month).toContain('truncate whitespace-nowrap');
    expect(month).toContain('title={row.meta}');
    expect(month).toContain('flex-1 truncate whitespace-nowrap text-right');
    expect(docs).toContain('truncate whitespace-nowrap');
  });
});

describe('T9b · botón Nuevo chat conectado al panel de nuevo chat', () => {
  test('abre NewChatPane y su buscador se enfoca al montarse', () => {
    const pane = read('src/components/whatsapp/ChatListPane.svelte');
    expect(pane).toContain('let searchInput = $state<HTMLInputElement | null>(null);');
    expect(pane).toContain('function startNewChat(): void {');
    expect(pane).toContain('newChatOpen = true;');
    expect(pane).toContain('<NewChatPane');
    const newChat = read('src/components/whatsapp/NewChatPane.svelte');
    expect(newChat).toContain('bind:this={inputEl}');
    expect(newChat).toContain('void tick().then(() => inputEl?.focus());');
    expect(pane).toContain('aria-label="Nuevo chat" title="Nuevo chat" onclick={startNewChat}');
    expect(pane).toContain('bind:this={searchInput}');
    const store = read('src/scripts/chats-store.svelte.ts');
    expect(store).toContain('chat.contact_only');
    expect(store).toContain('waChatsList({');
  });
});

describe('T9b · primera tarjeta de Destacados sin aspecto de seleccionada', () => {
  test('StarredCard siempre usa glass-card', () => {
    const card = read('src/components/whatsapp/starred/StarredCard.svelte');
    const view = read('src/components/whatsapp/starred/StarredView.svelte');
    expect(card).not.toContain('glass-row-active');
    expect(card).not.toContain('featured');
    expect(view).not.toContain('featured=');
  });
});
