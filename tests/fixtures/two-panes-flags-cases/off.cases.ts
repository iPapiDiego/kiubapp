/** SPLIT_ENABLED = false: no existe «Abrir al lado» en menú, fila ni paleta. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  bus, chat, mount, reset, setPlatform, single, wait,
} from '../two-panes-ui/panes';
import { listCommands } from '../../../src/scripts/command-registry';
import { registerBuiltinCommands } from '../../../src/scripts/command-builtins';

const { openChatMenu, closeChatMenu } = await import('../../../src/scripts/chat-menu.svelte');
const { createCommandPalette } = await import('../../../src/scripts/command-palette.svelte');

const stops: (() => void)[] = [];
afterEach(async () => {
  closeChatMenu();
  stops.splice(0).forEach((stop) => stop());
  await reset();
  setPlatform('macos');
});

const row = {
  jid: 'b', name: 'Beatriz', kind: 'direct', unread: 0, pinned: false, muted: false, archived: false,
  last: null,
} as any;

describe('SPLIT_ENABLED apagado', () => {
  for (const [platform, mods] of [['macos', { metaKey: true, ctrlKey: false }], ['linux', { ctrlKey: true, metaKey: false }]] as const) {
    test(`${platform}: Cmd/Ctrl+clic en la fila selecciona como siempre, no abre otro panel`, async () => {
      setPlatform(platform);
      bus.selectConversation(chat('a'));
      const opened: string[] = [];
      const view = await mount('src/components/whatsapp/ChatRow.svelte', {
        chat: row, now: 0, onselect: (jid: string) => opened.push(jid),
      });
      stops.push(view.stop);
      const option = view.find('div').find((n) => n.names.includes('role') && n.get('role') === 'option')!;
      option.get('onclick')({ button: 0, preventDefault() {}, stopPropagation() {}, ...mods });
      expect(opened).toEqual(['b']);
      expect(bus.panelSelection('right')).toBeNull();
    });
  }

  test('el menú del chat no ofrece «Abrir al lado»', async () => {
    bus.selectConversation(chat('a'));
    const view = await mount('src/components/whatsapp/ChatMenuHost.svelte', {});
    stops.push(view.stop);
    openChatMenu({ chat: row, x: 1, y: 1, photo: false, onopen() {} });
    await wait();
    const items = view.props('ContextMenu').items as { label: string }[];
    expect(items.some((item) => /abrir al lado/i.test(item.label))).toBe(false);
    expect(items.map((item) => item.label)).toContain('Abrir');
  });

  test('la paleta ignora Cmd/Ctrl+Intro y sigue abriendo en el panel activo', async () => {
    bus.selectConversation(chat('a'));
    const opened: string[] = [];
    const palette = createCommandPalette({
      store: { activeChats: [row], channelChats: [], communityChats: [], archivedChats: [] },
      platform: 'macos', document, openChat: (target) => { opened.push(target.jid); },
    });
    stops.push(() => palette.dispose());
    expect(palette.openPalette()).toBe(true);
    const event = { key: 'Enter', metaKey: true, preventDefault() {}, stopPropagation() {} };
    expect(palette.handleKeydown(event)).toBe(false);
    expect(bus.panelSelection('right')).toBeNull();
    expect(opened).toEqual([]);
    expect(palette.open).toBe(true);
    expect(palette.handleKeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} })).toBe(true);
    expect(opened).toEqual(['b']);
  });

  test('la paleta no registra la acción «Abrir al lado»', () => {
    const dispose = registerBuiltinCommands({
      navigate() {}, openSettingsCategory() {}, applyTheme() {}, lockApp() {}, canLock: () => false,
      openChat() {}, currentConversation: () => null, markOpenChatRead() {},
    });
    stops.push(dispose);
    expect(listCommands().some((command) => /abrir al lado/i.test(command.title))).toBe(false);
  });

  test('con un solo panel todo sigue igual: envía, sin cerrar ni marcar activo', async () => {
    const only = await single('a');
    expect(only.props('Composer')?.chatJid).toBe('a');
    expect(only.shown('button').filter((n) => n.names.includes('aria-label')
      && /cerrar (este )?panel/i.test(String(n.get('aria-label'))))).toHaveLength(0);
    const main = only.nodes.find((n) => n.tag === 'main')!;
    expect(main.get('class')).toBe('glass-main absolute inset-0 z-10 flex h-full min-h-0 min-w-0 text-on-surface');
    expect(main.get('aria-label')).toBe('Conversación activa');
    expect(main.get('data-active-panel')).toBeUndefined();
    expect(only.nodes[0]!.get('role')).toBeUndefined();
    expect(only.nodes[0]!.get('aria-label')).toBeUndefined();
    expect(only.shown('span').filter((n) => n.get('data-active-panel') === 'true')).toHaveLength(0);
  });
});
