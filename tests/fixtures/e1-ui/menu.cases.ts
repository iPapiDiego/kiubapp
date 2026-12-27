/** E1 · «Abrir al lado» solo si el chat no está abierto y Cmd/Ctrl+clic no duplica. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  bus, chat, mount, reset, setPlatform, wait, type Mounted,
} from '../two-panes-ui/panes';

const { openChatMenu, closeChatMenu } = await import('../../../src/scripts/chat-menu.svelte');
const { createCommandPalette } = await import('../../../src/scripts/command-palette.svelte');

const stops: (() => void)[] = [];

function row(jid: string, name = `Chat ${jid}`) {
  return {
    jid, name, kind: 'direct' as const, unread: 0, pinned: false, muted: false, archived: false,
    favorite: false, last: null,
  };
}

afterEach(async () => {
  closeChatMenu();
  stops.splice(0).forEach((stop) => stop());
  setPlatform('macos');
  await reset();
});

async function mountMenu(): Promise<Mounted> {
  const view = await mount('src/components/whatsapp/ChatMenuHost.svelte', {});
  stops.push(view.stop);
  return view;
}

async function menuItems(view: Mounted, target: ReturnType<typeof row>) {
  openChatMenu({ chat: target, x: 1, y: 1, photo: false, onopen() {} });
  await wait();
  const props = view.props('ContextMenu');
  const items = props.items as { id: string; label: string; onselect: () => void }[];
  return items;
}

describe('E1 · menú de la lista: «Abrir al lado» según chat abierto', () => {
  test('con un solo panel, el chat abierto no lo ofrece; otro chat sí lo abre a la derecha', async () => {
    bus.selectConversation(chat('a'));
    const view = await mountMenu();
    const openItems = await menuItems(view, row('a'));
    expect(openItems.some((item) => /abrir al lado/i.test(item.label))).toBe(false);
    expect(openItems.some((item) => item.id === 'open')).toBe(true);
    closeChatMenu();

    const otherItems = await menuItems(view, row('b'));
    const beside = otherItems.find((item) => /abrir al lado/i.test(item.label));
    expect(beside).toBeDefined();
    beside!.onselect();
    expect(bus.panelSelection('left')?.jid).toBe('a');
    expect(bus.panelSelection('right')?.jid).toBe('b');
  });

  test('con dos paneles, ninguno de los abiertos lo ofrece; un tercer chat sí y sustituye al derecho', async () => {
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    const view = await mountMenu();
    for (const jid of ['a', 'b']) {
      const items = await menuItems(view, row(jid));
      expect(items.some((item) => /abrir al lado/i.test(item.label)), jid).toBe(false);
      closeChatMenu();
    }
    const third = await menuItems(view, row('c'));
    const beside = third.find((item) => /abrir al lado/i.test(item.label));
    expect(beside).toBeDefined();
    beside!.onselect();
    expect(bus.panelSelection('left')?.jid).toBe('a');
    expect(bus.panelSelection('right')?.jid).toBe('c');
    expect(bus.activePanel()).toBe('right');
  });
});

describe('E1 · Cmd/Ctrl+clic y paleta sobre un chat ya abierto', () => {
  for (const [platform, mod] of [['macos', { metaKey: true, ctrlKey: false }], ['linux', { ctrlKey: true, metaKey: false }]] as const) {
    test(`${platform}: Cmd/Ctrl+clic solo activa el panel donde ya está, sin duplicarlo`, async () => {
      setPlatform(platform);
      bus.selectConversation(chat('a'));
      bus.openBeside(chat('b'));
      expect(bus.activePanel()).toBe('right');
      const opened: string[] = [];
      const view = await mount('src/components/whatsapp/ChatRow.svelte', {
        chat: row('a'), now: 0, onselect: (jid: string) => opened.push(jid),
      });
      stops.push(view.stop);
      const option = view.find('div').find((n) => n.names.includes('role') && n.get('role') === 'option')!;
      option.get('onclick')({ button: 0, preventDefault() {}, stopPropagation() {}, ...mod });
      expect(opened).toEqual([]);
      expect(bus.activePanel()).toBe('left');
      expect(bus.panelSelection('left')?.jid).toBe('a');
      expect(bus.panelSelection('right')?.jid).toBe('b');
    });
  }

  test('la paleta con Cmd/Ctrl+Intro sobre un chat ya abierto lo enfoca sin duplicarlo', async () => {
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    const opened: string[] = [];
    const palette = createCommandPalette({
      store: { activeChats: [row('a')], channelChats: [], communityChats: [], archivedChats: [] },
      platform: 'macos', document, openChat: (target) => { opened.push(target.jid); },
    });
    stops.push(() => palette.dispose());
    expect(palette.openPalette()).toBe(true);
    palette.handleKeydown({ key: 'Enter', metaKey: true, preventDefault() {}, stopPropagation() {} });
    await wait();
    expect(opened).toEqual([]);
    expect(bus.activePanel()).toBe('left');
    expect(bus.panelSelection('left')?.jid).toBe('a');
    expect(bus.panelSelection('right')?.jid).toBe('b');
  });

  test('la paleta con Cmd/Ctrl+Intro sobre otro chat sigue abriéndolo al lado', async () => {
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    const opened: string[] = [];
    const palette = createCommandPalette({
      store: { activeChats: [row('c')], channelChats: [], communityChats: [], archivedChats: [] },
      platform: 'macos', document, openChat: (target) => { opened.push(target.jid); },
    });
    stops.push(() => palette.dispose());
    expect(palette.openPalette()).toBe(true);
    palette.handleKeydown({ key: 'Enter', metaKey: true, preventDefault() {}, stopPropagation() {} });
    await wait();
    expect(opened).toEqual([]);
    expect(bus.panelSelection('left')?.jid).toBe('a');
    expect(bus.panelSelection('right')?.jid).toBe('c');
  });

  test('el menú de la cabecera no ofrece «Abrir al lado»', async () => {
    bus.selectConversation(chat('a'));
    const view = await mount('src/components/whatsapp/info/HeaderIdentity.svelte', {
      chat: chat('a'), avatar: null, online: false, status: '',
    });
    stops.push(view.stop);
    const props = view.props('ContextMenu');
    const labels = (props?.items ?? []).map((item: { label: string }) => item.label);
    expect(labels).toContain('Ver información');
    expect(labels.some((label: string) => /abrir al lado/i.test(label))).toBe(false);
  });
});
