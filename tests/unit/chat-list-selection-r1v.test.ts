import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Chat } from '../../src/types/wa';
import { createChatListActions } from '../../src/scripts/chat-list-actions';
import {
  currentConversation, onConversationChange, resetConversationPanels, selectConversation,
  setChatPanelView,
} from '../../src/scripts/conversation-bus';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function chat(jid: string, overrides: Partial<Chat> = {}): Chat {
  return {
    jid, name: jid, kind: 'direct', last: null, unread: 0, pinned: false, archived: false,
    muted: false, favorite: false, ...overrides,
  };
}

const A = chat('a@s.whatsapp.net', { name: 'A' });
const B = chat('b@s.whatsapp.net', { name: 'B' });
const ARCH1 = chat('arch1@s.whatsapp.net', { name: 'Arch 1', archived: true });
const ARCH2 = chat('arch2@s.whatsapp.net', { name: 'Arch 2', archived: true });

function setup(options: {
  active?: Chat[]; archived?: Chat[]; contactMatches?: Chat[];
  state?: Record<string, unknown>;
} = {}) {
  const active = options.active ?? [A, B];
  const archived = options.archived ?? [ARCH1, ARCH2];
  const contactMatches = options.contactMatches ?? [];
  const state: Record<string, any> = {
    filter: 'all', inputQuery: '', query: '', panelView: 'list', menuOpen: false, now: 0,
    scrollTop: 0, viewportHeight: 500, activeJid: null, focusedJid: null,
    selectedContactJid: null, looseContact: null, textScale: 'normal',
    sectionActive: true, pendingDemoOpen: false, ...options.state,
  };
  const actions = createChatListActions({
    state: state as any,
    native: true,
    store: { loaded: true, searchContacts: async () => {}, unarchive: () => false } as any,
    refs: { scroller: () => null, moreButton: () => null, menuEl: () => null },
    lists: () => ({ active, archived }),
    visible: () => active,
    focusedIndex: () => -1,
    rowHeight: () => 64,
    activeChat: () => null,
    contactMatches: () => contactMatches,
    selectedContact: () => null,
  });
  return { state, actions, active, archived, contactMatches };
}

beforeEach(() => {
  resetConversationPanels(false);
  setChatPanelView('list');
  selectConversation(null);
});
afterEach(() => { selectConversation(null); });

describe('r1v · recuerdo por vista al entrar y salir de Archivados', () => {
  test('volver a Chats reabre el mismo chat y conserva la posición', () => {
    const { state, actions } = setup();
    actions.selectChat(A.jid);
    state.scrollTop = 1700;
    expect(currentConversation()?.jid).toBe(A.jid);

    actions.applyPanelView('archived');
    expect(state.panelView).toBe('archived');
    expect(state.activeJid).toBe(ARCH1.jid);
    expect(currentConversation()?.jid).toBe(ARCH1.jid);

    actions.applyPanelView('list');
    expect(state.activeJid).toBe(A.jid);
    expect(currentConversation()?.jid).toBe(A.jid);
    expect(state.scrollTop).toBe(1700);
  });

  test('recuerda por separado el último archivado y cae al primero si desaparece', () => {
    const { state, actions, archived } = setup();
    actions.selectChat(A.jid);
    actions.applyPanelView('archived');
    actions.openArchivedChat(ARCH2.jid);
    actions.applyPanelView('list');
    expect(state.activeJid).toBe(A.jid);

    actions.applyPanelView('archived');
    expect(state.activeJid).toBe(ARCH2.jid);
    actions.applyPanelView('list');
    archived.splice(archived.findIndex((item) => item.jid === ARCH2.jid), 1);
    actions.applyPanelView('archived');
    expect(state.activeJid).toBe(ARCH1.jid);
  });

  test('restaura un contacto suelto sin chat previo y lo olvida si ya no existe', () => {
    const loose = { jid: 'suelto@s.whatsapp.net', name: 'Suelto' };
    const { state, actions } = setup({
      state: { looseContact: loose },
      contactMatches: [],
    });
    actions.selectContact(loose.jid);
    expect(state.selectedContactJid).toBe(loose.jid);
    expect(currentConversation()?.jid).toBe(loose.jid);

    actions.applyPanelView('archived');
    expect(state.selectedContactJid).toBeNull();
    expect(state.looseContact).toBeNull();
    actions.applyPanelView('list');
    expect(state.activeJid).toBeNull();
    expect(state.selectedContactJid).toBe(loose.jid);
    expect(state.looseContact).toEqual(loose);
    expect(currentConversation()?.jid).toBe(loose.jid);

    const result = setup({ contactMatches: [chat('buscado@s.whatsapp.net', { name: 'Buscado', contact_only: true })] });
    const buscado = 'buscado@s.whatsapp.net';
    result.actions.selectContact(buscado);
    result.actions.applyPanelView('archived');
    result.actions.applyPanelView('list');
    expect(result.state.selectedContactJid).toBe(buscado);
    result.actions.applyPanelView('archived');
    result.contactMatches.length = 0;
    result.actions.applyPanelView('list');
    expect(result.state.activeJid).toBeNull();
    expect(result.state.selectedContactJid).toBeNull();
    expect(currentConversation()).toBeNull();
  });

  test('un chat recordado archivado o eliminado no se reabre', () => {
    const { state, actions, active, archived } = setup();
    actions.selectChat(A.jid);
    actions.applyPanelView('archived');
    active.splice(active.findIndex((item) => item.jid === A.jid), 1);
    archived.push({ ...A, archived: true });
    actions.reconcileSelection();
    actions.applyPanelView('list');
    expect(state.activeJid).toBeNull();
    expect(currentConversation()).toBeNull();

    const deleted = setup();
    deleted.actions.selectChat(B.jid);
    deleted.actions.applyPanelView('archived');
    deleted.active.splice(deleted.active.findIndex((item) => item.jid === B.jid), 1);
    deleted.actions.reconcileSelection();
    deleted.actions.applyPanelView('list');
    expect(deleted.state.activeJid).toBeNull();
    expect(currentConversation()).toBeNull();
  });

  test('no restaura la conversación mientras Chats está oculta', () => {
    const { state, actions } = setup();
    actions.selectChat(A.jid);
    selectConversation(null, { origin: 'channels' });
    state.sectionActive = false;
    actions.applyPanelView('archived');
    expect(state.activeJid).toBe(ARCH1.jid);
    expect(currentConversation()).toBeNull();
    actions.applyPanelView('list');
    expect(state.activeJid).toBe(A.jid);
    expect(currentConversation()).toBeNull();
  });
});

describe('r1v · origen de las limpiezas de sección y bloqueo', () => {
  test('Canales y Comunidades no borran la selección de la lista', () => {
    const { state, actions } = setup();
    actions.selectChat(A.jid);
    actions.followConversation(null, 'communities');
    expect(state.activeJid).toBe(A.jid);
    actions.followConversation(null, 'channels');
    expect(state.activeJid).toBe(A.jid);
    actions.followConversation('canal@newsletter', 'channels');
    expect(state.activeJid).toBe(A.jid);
    actions.applyPanelView('archived');
    expect(state.activeJid).toBe(ARCH1.jid);
    actions.applyPanelView('list');
    expect(state.activeJid).toBe(A.jid);
    expect(currentConversation()?.jid).toBe(A.jid);
  });

  test('una limpieza del sistema (bloqueo/suspensión) sí limpia selección y recuerdo', () => {
    const { state, actions } = setup();
    actions.selectChat(A.jid);
    actions.followConversation(null);
    expect(state.activeJid).toBeNull();
    expect(state.selectedContactJid).toBeNull();
    actions.applyPanelView('archived');
    actions.applyPanelView('list');
    expect(state.activeJid).toBeNull();
    expect(currentConversation()).toBeNull();
  });

  test('Llamadas y chats abiertos desde fuera siguen mandando sobre lo recordado', () => {
    const { state, actions } = setup();
    actions.selectChat(A.jid);
    actions.applyPanelView('archived');
    actions.followConversation(B.jid, 'system');
    expect(state.panelView).toBe('list');
    expect(state.activeJid).toBe(B.jid);
    actions.applyPanelView('archived');
    actions.applyPanelView('list');
    expect(state.activeJid).toBe(B.jid);
    expect(currentConversation()?.jid).toBe(B.jid);
  });

  test('conversation-bus propaga el origen a los oyentes', () => {
    const seen: { jid: string | null; origin?: string }[] = [];
    const stop = onConversationChange((value, meta) => {
      seen.push({ jid: value?.jid ?? null, origin: meta?.origin });
    });
    try {
      selectConversation({ jid: 'a', name: 'A', kind: 'direct' }, { origin: 'list' });
      selectConversation({ jid: 'b', name: 'B', kind: 'direct' }, { origin: 'channels' });
      selectConversation(null, { origin: 'communities' });
      selectConversation({ jid: 'c', name: 'C', kind: 'direct' });
      selectConversation(null);
    } finally {
      stop();
    }
    expect(seen).toEqual([
      { jid: 'a', origin: 'list' },
      { jid: 'b', origin: 'channels' },
      { jid: null, origin: 'communities' },
      { jid: 'c', origin: 'system' },
      { jid: null, origin: 'system' },
    ]);
  });

  test('Canales, Comunidades y la lista declaran su origen', () => {
    expect(read('src/components/whatsapp/channels/ChannelsPane.svelte'))
      .toContain("origin: 'channels'");
    expect(read('src/components/whatsapp/channels/ChannelsPane.svelte'))
      .toContain("selectConversation(null, { origin: 'channels' })");
    expect(read('src/components/whatsapp/communities/CommunitiesView.svelte'))
      .toContain("origin: 'communities'");
    expect(read('src/components/whatsapp/communities/CommunitiesView.svelte'))
      .toContain("selectConversation(null, { origin: 'communities' })");
    expect(read('src/components/whatsapp/ChatListPane.svelte'))
      .toContain('meta?.origin');
  });
});

function withDom(run: (window: EventTarget) => void): void {
  const globals = globalThis as Record<string, any>;
  const previous = {
    window: globals.window, document: globals.document,
    requestAnimationFrame: globals.requestAnimationFrame,
  };
  const window = new EventTarget();
  globals.window = window;
  globals.document = { querySelector: (selector: string) => selector === '#chats-pane' ? { hidden: false } : null };
  globals.requestAnimationFrame = (callback: () => void) => { callback(); return 0; };
  try {
    run(window);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
  }
}

describe('r1v · escuchas reales de la lista', () => {
  test('bloquear la app limpia la selección y lo recordado', () => {
    withDom((window) => {
      const { state, actions } = setup();
      const stop = actions.attach();
      try {
        actions.selectChat(A.jid);
        window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
        expect(state.activeJid).toBeNull();
        expect(state.selectedContactJid).toBeNull();
        window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));
        actions.applyPanelView('archived');
        actions.applyPanelView('list');
        expect(state.activeJid).toBeNull();
        expect(currentConversation()).toBeNull();
      } finally {
        stop();
      }
    });
  });

  test('un aviso o la paleta manda sobre lo recordado y un contacto suelto se recuerda', () => {
    withDom((window) => {
      const { state, actions } = setup();
      const stop = actions.attach();
      try {
        actions.selectChat(A.jid);
        actions.applyPanelView('archived');
        window.dispatchEvent(new CustomEvent('shell-open-chat', { detail: { chatJid: B.jid, name: B.name } }));
        expect(state.panelView).toBe('list');
        expect(state.activeJid).toBe(B.jid);
        expect(currentConversation()?.jid).toBe(B.jid);
        actions.applyPanelView('archived');
        actions.applyPanelView('list');
        expect(state.activeJid).toBe(B.jid);

        window.dispatchEvent(new CustomEvent('shell-open-chat', {
          detail: { chatJid: 'nuevo@s.whatsapp.net', name: 'Nuevo' },
        }));
        expect(state.selectedContactJid).toBe('nuevo@s.whatsapp.net');
        expect(state.looseContact).toEqual({ jid: 'nuevo@s.whatsapp.net', name: 'Nuevo' });
        actions.applyPanelView('archived');
        actions.applyPanelView('list');
        expect(state.selectedContactJid).toBe('nuevo@s.whatsapp.net');
        expect(state.activeJid).toBeNull();
        expect(currentConversation()?.jid).toBe('nuevo@s.whatsapp.net');
      } finally {
        stop();
      }
    });
  });

  test('al volver a Chats tras una limpieza ajena restaura el chat sin depender del orden', () => {
    withDom((window) => {
      const { state, actions } = setup();
      const stop = actions.attach();
      try {
        actions.selectChat(A.jid);
        window.dispatchEvent(new CustomEvent('shell-view-changed', {
          detail: { section: 'communities', panel: 'whatsapp' },
        }));
        selectConversation(null, { origin: 'communities' });
        actions.followConversation(null, 'communities');
        window.dispatchEvent(new CustomEvent('shell-view-changed', {
          detail: { section: 'chats', panel: 'whatsapp' },
        }));
        expect(state.sectionActive).toBe(true);
        expect(state.activeJid).toBe(A.jid);
        expect(currentConversation()?.jid).toBe(A.jid);
      } finally {
        stop();
      }
    });
  });
});
