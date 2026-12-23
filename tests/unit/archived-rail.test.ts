import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  chatPanelView,
  onChatPanelViewChange,
  setChatPanelView,
  type ChatPanelView,
} from '../../src/scripts/conversation-bus';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('vista de la columna de chats compartida', () => {
  test('cambia entre lista y archivados y avisa a los listeners', () => {
    setChatPanelView('list');
    const seen: ChatPanelView[] = [];
    const stop = onChatPanelViewChange((view) => seen.push(view));
    try {
      expect(chatPanelView()).toBe('list');
      setChatPanelView('archived');
      expect(chatPanelView()).toBe('archived');
      setChatPanelView('archived');
      setChatPanelView('list');
      expect(chatPanelView()).toBe('list');
      expect(seen).toEqual(['archived', 'list']);
    } finally {
      stop();
      setChatPanelView('list');
    }
  });

  test('al cancelar la suscripción deja de recibir cambios', () => {
    setChatPanelView('list');
    const seen: ChatPanelView[] = [];
    const stop = onChatPanelViewChange((view) => seen.push(view));
    stop();
    try {
      setChatPanelView('archived');
      expect(seen).toEqual([]);
    } finally {
      setChatPanelView('list');
    }
  });
});

describe('Archivados en la barra lateral', () => {
  test('la barra muestra Archivados entre Chats y Llamadas con el icono archive', () => {
    const rail = read('src/components/whatsapp/NavRail.astro');
    const archived = rail.indexOf("section: 'archived'");
    expect(archived).toBeGreaterThan(rail.indexOf("section: 'chats'"));
    expect(archived).toBeLessThan(rail.indexOf("section: 'calls'"));
    expect(rail).toContain("label: 'Archivados'");
    expect(rail).toContain('icon: ICONS.archive');
    expect(rail).toContain("badgeId: 'rail-archived-count'");
  });

  test('la lista comparte la vista con el bus y conserva Archivados en el menú', () => {
    const pane = read('src/components/whatsapp/ChatListPane.svelte');
    expect(pane).toContain('onclick={openArchived}');
    expect(pane).toContain("setChatPanelView('archived')");
    expect(pane).toContain("setChatPanelView('list')");
    expect(pane).toContain('onChatPanelViewChange(applyPanelView)');
  });

  test('la barra marca un único destino activo según la vista de chats', () => {
    const shell = read('src/scripts/shell.ts');
    expect(shell).toContain("section === 'archived' ? 'chats' : section");
    expect(shell).toContain('chatPanelView()');
    expect(shell).toContain('onChatPanelViewChange(syncActiveRail)');
    expect(shell).toContain('chats-archived-total');
  });
});
