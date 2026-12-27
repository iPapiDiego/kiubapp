/** E1 · panel de información con runtime nativo simulado (apertura, foto, chat_info y cierre). */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  bus, chat, mount, overrideInvoke, reset, wait, type Mounted,
} from '../two-panes-ui/panes';

const { chatInfoPanel, closeChatInfo, openChatInfo } = await import('../../../src/scripts/chat-info-panel.svelte');
const { chatInfoCache } = await import('../../../src/scripts/people-data');
const { clearChatAvatars } = await import('../../../src/scripts/chat-avatar');
const { openChatMenu, closeChatMenu } = await import('../../../src/scripts/chat-menu.svelte');
const { createCommandPalette } = await import('../../../src/scripts/command-palette.svelte');

const stops: Mounted[] = [];
const listeners: (() => void)[] = [];
const win = window as unknown as EventTarget;

function row(jid: string, name = `Chat ${jid}`) {
  return {
    jid, name, kind: 'direct' as const, unread: 0, pinned: false, muted: false, archived: false,
    favorite: false, last: null,
  };
}
const selection = (jid: string) => ({ jid, name: `Chat ${jid}`, kind: 'direct' as const });
const infoFor = (jid: string, extra: Record<string, unknown> = {}) => ({
  jid, name: `Chat ${jid}`, kind: 'direct', phone_formatted: '+34 600 000 000',
  about: 'Sobre mí de prueba', member_count: null, media_count: 0, starred_count: 0, ...extra,
});

function emptyPages() {
  overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
  overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
}
function noPhoto() {
  overrideInvoke('wa_chat_avatar', () => ({ png: null }));
  overrideInvoke('wa_chat_avatar_full', () => ({ png: null }));
}
async function mountView(component: string, props: Record<string, unknown>): Promise<Mounted> {
  const view = await mount(component, props);
  stops.push(view);
  return view;
}
async function openPanel(jid: string, props: Record<string, unknown> = {}) {
  bus.selectConversation(selection(jid));
  openChatInfo(jid);
  const view = await mountView('src/components/whatsapp/info/ChatInfoPanel.svelte', {
    chat: { ...row(jid), archived: false }, ...props,
  });
  await wait(20);
  return view;
}
function hasAlert(view: Mounted): boolean {
  return view.shown('p').some((n) => n.get('role') === 'alert');
}
function hasSection(view: Mounted, label: string): boolean {
  return view.shown('section').some((n) => n.get('aria-label') === label);
}

afterEach(async () => {
  closeChatMenu();
  closeChatInfo();
  stops.splice(0).forEach((view) => view.stop());
  listeners.splice(0).forEach((stop) => stop());
  chatInfoCache.release();
  clearChatAvatars();
  await reset();
});

describe('E1 · abrir la información desde cada entrada', () => {
  test('desde la cabecera (nombre y foto) y desde su menú «Ver información»', async () => {
    noPhoto();
    emptyPages();
    const header = await mountView('src/components/whatsapp/info/HeaderIdentity.svelte', {
      chat: selection('cab'), avatar: null, online: false, status: '',
    });
    const nameButton = header.shown('button').find((n) => n.names.includes('aria-expanded'))!;
    nameButton.get('onclick')();
    await wait();
    expect([chatInfoPanel.open, chatInfoPanel.jid]).toEqual([true, 'cab']);
    const info = await mountView('src/components/whatsapp/info/ConversationInfo.svelte', { selection: selection('cab') });
    expect(info.shown('ChatInfoPanel')).toHaveLength(1);
    nameButton.get('onclick')();
    await wait();
    expect(chatInfoPanel.open).toBe(false);

    const photoButton = header.shown('button').find((n) => n.get('aria-label') === 'Información del chat')!;
    photoButton.get('onclick')({ currentTarget: photoButton });
    await wait();
    expect([chatInfoPanel.open, chatInfoPanel.jid]).toEqual([true, 'cab']);
    photoButton.get('oncontextmenu')({
      preventDefault() {}, clientX: 10, clientY: 10,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 40 }) },
    });
    await wait();
    const menuItem = header.props('ContextMenu').items.find((item: { id: string }) => item.id === 'info');
    expect(menuItem.label).toBe('Ver información');
    closeChatInfo();
    menuItem.onselect();
    expect([chatInfoPanel.open, chatInfoPanel.jid]).toEqual([true, 'cab']);
  });

  test('desde el menú de la lista con el chat ya abierto no lo reabre', async () => {
    noPhoto();
    emptyPages();
    bus.selectConversation(selection('a'));
    const opened: unknown[] = [];
    const onOpen = (event: Event): void => { opened.push((event as CustomEvent).detail); };
    win.addEventListener('wa-chat-open', onOpen);
    listeners.push(() => win.removeEventListener('wa-chat-open', onOpen));
    const host = await mountView('src/components/whatsapp/ChatMenuHost.svelte', {});
    openChatMenu({ chat: row('a'), x: 1, y: 1, photo: false, onopen() {} });
    await wait();
    const item = host.props('ContextMenu').items.find((entry: { id: string }) => entry.id === 'info');
    closeChatMenu();
    item.onselect();
    expect([chatInfoPanel.open, chatInfoPanel.jid]).toEqual([true, 'a']);
    expect(opened).toEqual([]);
  });

  test('desde el menú de la lista con el chat cerrado lo abre y muestra el panel', async () => {
    noPhoto();
    emptyPages();
    bus.selectConversation(selection('a'));
    const opened: unknown[] = [];
    const onOpen = (event: Event): void => { opened.push((event as CustomEvent).detail); };
    win.addEventListener('wa-chat-open', onOpen);
    listeners.push(() => win.removeEventListener('wa-chat-open', onOpen));
    const host = await mountView('src/components/whatsapp/ChatMenuHost.svelte', {});
    openChatMenu({ chat: row('b'), x: 1, y: 1, photo: false, onopen() {} });
    await wait();
    const item = host.props('ContextMenu').items.find((entry: { id: string }) => entry.id === 'info');
    closeChatMenu();
    item.onselect();
    expect([chatInfoPanel.open, chatInfoPanel.jid]).toEqual([true, 'b']);
    expect(opened).toEqual([{ chatJid: 'b' }]);
    // La lista/shell abre el chat pedido; la conversación pasa a ser la suya y el panel sigue visible.
    bus.selectConversation(selection('b'));
    const info = await mountView('src/components/whatsapp/info/ConversationInfo.svelte', { selection: selection('b') });
    expect(info.shown('ChatInfoPanel')).toHaveLength(1);
    expect(chatInfoPanel.open).toBe(true);
  });

  test('la paleta abre el chat y el panel sigue respondiendo; cambiar de chat lo cierra', async () => {
    noPhoto();
    emptyPages();
    const opened: string[] = [];
    const palette = createCommandPalette({
      store: { activeChats: [row('p1'), row('p2')], channelChats: [], communityChats: [], archivedChats: [] },
      platform: 'macos', document,
      openChat: (target) => {
        opened.push(target.jid);
        bus.selectConversation(selection(target.jid));
      },
    });
    listeners.push(() => palette.dispose());
    expect(palette.openPalette()).toBe(true);
    palette.setQuery('p1');
    palette.handleKeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
    await wait();
    expect(opened).toEqual(['p1']);
    expect(palette.open).toBe(false);
    const header = await mountView('src/components/whatsapp/info/HeaderIdentity.svelte', {
      chat: selection('p1'), avatar: null, online: false, status: '',
    });
    header.shown('button').find((n) => n.names.includes('aria-expanded'))!.get('onclick')();
    await wait();
    expect([chatInfoPanel.open, chatInfoPanel.jid]).toEqual([true, 'p1']);
    expect(palette.openPalette()).toBe(true);
    palette.setQuery('p2');
    expect(palette.handleKeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} })).toBe(true);
    await wait();
    expect(bus.currentConversation()?.jid).toBe('p2');
    expect(chatInfoPanel.open).toBe(false);
  });
});

describe('E1 · foto caducada, sin foto, chat_info que falla o tarda', () => {
  test('sin foto y con foto caducada quedan las iniciales y no se rompe nada', async () => {
    emptyPages();
    overrideInvoke('wa_chat_info', (args) => infoFor(args.chatJid, { media_count: 0 }));
    noPhoto();
    const none = await openPanel('nofoto');
    expect(hasAlert(none)).toBe(false);
    expect(none.shown('img').filter((n) => n.names.some((name) => name === 'src'))).toHaveLength(0);
    expect(none.shown('div').some((n) => n.get('aria-hidden') === 'true')).toBe(true);
    expect(hasSection(none, 'Info')).toBe(true);

    overrideInvoke('wa_chat_avatar', () => Promise.reject(new Error('avatar caducado')));
    overrideInvoke('wa_chat_avatar_full', () => Promise.reject(new Error('foto caducada')));
    const expired = await openPanel('caducada');
    expect(hasAlert(expired)).toBe(false);
    expect(expired.shown('img').filter((n) => n.names.includes('src'))).toHaveLength(0);
    expect(expired.shown('div').some((n) => n.get('aria-hidden') === 'true')).toBe(true);
  });

  test('con foto válida se muestra la miniatura y después la grande', async () => {
    emptyPages();
    overrideInvoke('wa_chat_info', (args) => infoFor(args.chatJid));
    overrideInvoke('wa_chat_avatar', () => ({ png: 'data:image/png;base64,mini' }));
    overrideInvoke('wa_chat_avatar_full', async () => {
      await new Promise((done) => setTimeout(done, 5));
      return { png: 'data:image/png;base64,grande' };
    });
    const view = await openPanel('confoto');
    await wait(20);
    expect(view.shown('img').filter((n) => n.names.includes('src')).length).toBeGreaterThan(0);
  });

  test('si chat_info falla se avisa, no se inventan datos y el panel se puede cerrar', async () => {
    emptyPages();
    noPhoto();
    let calls = 0;
    overrideInvoke('wa_chat_info', () => { calls += 1; return Promise.reject(new Error('fallo')); });
    const view = await openPanel('falla');
    // Local y completa: si falla la local se pide igual la completa para poder avisar.
    expect(calls).toBe(2);
    expect(hasAlert(view)).toBe(true);
    expect(hasSection(view, 'Info')).toBe(false);
    const close = view.shown('button').find((n) => n.get('aria-label') === 'Cerrar información')!;
    close.get('onclick')();
    expect(chatInfoPanel.open).toBe(false);
  });

  test('si chat_info tarda se ve «Cargando…» y se puede cerrar con la X o cambiando de chat', async () => {
    emptyPages();
    noPhoto();
    const pending = Promise.withResolvers<unknown>();
    let calls = 0;
    overrideInvoke('wa_chat_info', () => { calls += 1; return pending.promise; });
    const view = await openPanel('tarda');
    expect(calls).toBe(1);
    expect(view.shown('p').some((n) => n.get('role') === 'status' && n.rendered())).toBe(true);
    const close = view.shown('button').find((n) => n.get('aria-label') === 'Cerrar información')!;
    close.get('onclick')();
    expect(chatInfoPanel.open).toBe(false);

    const second = await openPanel('tarda2');
    expect(chatInfoPanel.open).toBe(true);
    bus.selectConversation(selection('otro'));
    await wait();
    expect(chatInfoPanel.open).toBe(false);
    pending.resolve(infoFor('tarda'));
    await wait();
    expect(second.shown('button').some((n) => n.get('aria-label') === 'Cerrar información')).toBe(true);
  });

  test('Esc cierra el panel cuando no hay otra capa abierta', async () => {
    emptyPages();
    noPhoto();
    overrideInvoke('wa_chat_info', (args) => infoFor(args.chatJid));
    const view = await openPanel('esc');
    const windowNode = view.nodes.find((n) => n.tag === 'svelte:window');
    expect(windowNode).toBeDefined();
    const event = { key: 'Escape', defaultPrevented: false, preventDefault() {} };
    if (windowNode!.names.includes('onkeydowncapture')) {
      windowNode!.get('onkeydowncapture')(event);
      windowNode!.get('onkeydown')(event);
    } else {
      windowNode!.get('onkeydown')(event);
    }
    expect(chatInfoPanel.open).toBe(false);
  });

  test('buscar o saltar desde el panel solo lo cierra si flota en un panel estrecho', async () => {
    emptyPages();
    noPhoto();
    overrideInvoke('wa_chat_info', (args) => infoFor(args.chatJid));
    const { searchInChat } = await import('../../../src/components/whatsapp/info/panel-actions');
    const doc = document as unknown as { querySelector: (selector: string) => unknown };
    const original = doc.querySelector;
    const setPanelWidth = (width: number): void => {
      const panel = { getBoundingClientRect: () => ({ width }), clientWidth: width };
      doc.querySelector = (selector: string) => (selector === 'aside.chat-info:not([data-ghost])'
        ? { closest: (sel: string) => (sel === '[data-panel]' ? panel : null) }
        : original.call(doc, selector));
    };
    try {
      await openPanel('ancho');
      setPanelWidth(800);
      searchInChat('ancho');
      expect(chatInfoPanel.open).toBe(true);

      setPanelWidth(383);
      searchInChat('ancho');
      expect(chatInfoPanel.open).toBe(false);

      chatInfoPanel.open = true;
      chatInfoPanel.jid = 'ancho';
      setPanelWidth(365);
      searchInChat('ancho');
      expect(chatInfoPanel.open).toBe(false);
    } finally {
      doc.querySelector = original;
    }
  });
});
