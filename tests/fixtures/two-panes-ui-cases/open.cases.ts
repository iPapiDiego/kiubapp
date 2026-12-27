/** Entradas para «Abrir al lado», diálogos una sola vez y divisor. */
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { bus, chat, chatActions, mount, msg, reset, ROOT, setPlatform, wait, type Mounted } from '../two-panes-ui/panes';

const { openChatMenu, closeChatMenu } = await import('../../../src/scripts/chat-menu.svelte');
const { createCommandPalette } = await import('../../../src/scripts/command-palette.svelte');

const stops: (() => void)[] = [];
afterEach(async () => { closeChatMenu(); stops.splice(0).forEach((stop) => stop()); setPlatform('macos'); await reset(); });

const row = { jid: 'b', name: 'Beatriz', kind: 'direct', unread: 0, pinned: false, muted: false, archived: false, last_message: null } as any;
const keep = async (path: string, props: Record<string, unknown>): Promise<Mounted> => {
  const view = await mount(path, props);
  stops.push(view.stop);
  return view;
};

describe('3e-3 · «Abrir al lado»', () => {
  for (const [platform, mods] of [['macos', { metaKey: true, ctrlKey: false }], ['linux', { ctrlKey: true, metaKey: false }]] as const) {
    test(`${platform}: ⌘/Ctrl+clic en una fila abre a la derecha sin tocar el izquierdo`, async () => {
      setPlatform(platform);
      bus.selectConversation(chat('a'));
      const opened: string[] = [];
      const view = await keep('src/components/whatsapp/ChatRow.svelte', { chat: row, now: 0, onselect: (jid: string) => opened.push(jid) });
      const option = view.find('div').find((n) => n.names.includes('role') && n.get('role') === 'option')!;
      option.get('onclick')({ button: 0, preventDefault() {}, stopPropagation() {}, ...mods });
      expect(bus.panelSelection('right')?.jid).toBe('b');
      expect(bus.panelSelection('left')?.jid).toBe('a');
      expect(opened).toEqual([]);
      option.get('onclick')({ button: 0, preventDefault() {}, stopPropagation() {}, metaKey: false, ctrlKey: false });
      expect(opened).toEqual(['b']);
    });
  }

  test('el menú del chat lo ofrece y abre a la derecha', async () => {
    bus.selectConversation(chat('a'));
    const view = await keep('src/components/whatsapp/ChatMenuHost.svelte', {});
    openChatMenu({ chat: row, x: 1, y: 1, photo: false, onopen() {} });
    await wait();
    const item = view.props('ContextMenu').items.find((i: any) => /abrir al lado/i.test(i.label));
    expect(item).toBeDefined();
    item.onselect();
    expect(bus.panelSelection('right')?.jid).toBe('b');
    expect(bus.panelSelection('left')?.jid).toBe('a');
  });

  test('la paleta abre al lado con ⌘+Intro sobre un chat', async () => {
    bus.selectConversation(chat('a'));
    const opened: string[] = [];
    const palette = createCommandPalette({
      store: { activeChats: [row], channelChats: [], communityChats: [], archivedChats: [] },
      platform: 'macos', document, openChat: (c) => { opened.push(c.jid); },
    });
    stops.push(() => palette.dispose());
    expect(palette.openPalette()).toBe(true);
    palette.handleKeydown({ key: 'Enter', metaKey: true, preventDefault() {}, stopPropagation() {} });
    await wait();
    expect(bus.panelSelection('right')?.jid).toBe('b');
    expect(opened).toEqual([]);
  });

  test('el menú del chat no monta un segundo visor mientras haya algún panel con chat', async () => {
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    const view = await keep('src/components/whatsapp/ChatMenuHost.svelte', {});
    bus.selectConversation(null);
    await wait();
    expect(view.shown('MediaViewer')).toHaveLength(0);
  });
});

describe('3e-3 · una sola capa de diálogos', () => {
  for (const [type, dialog] of [['delete', 'DeleteDialog'], ['info', 'InfoDialog'], ['pin', 'PinDialog']] as const) {
    test(`${dialog} se pinta una vez con dos paneles`, async () => {
      bus.selectConversation(chat('a'));
      bus.openBeside(chat('b'));
      const layer = (jid: string) => keep('src/components/whatsapp/conversation/MessageActionsLayer.svelte', { chatJid: jid, messages: [], reply: null, pinnedId: null });
      const [left, right] = [await layer('a'), await layer('b')];
      const message = msg('m1', 'a');
      chatActions.open(type === 'delete' ? { type, messages: [message] } as any : { type, message } as any);
      await wait();
      expect(left.shown(dialog).length + right.shown(dialog).length).toBe(1);
    });
  }
});

interface Layout { split: boolean; left: number; right: number }
type SplitLayout = (input: { width: number; ratio: number; active: 'left' | 'right' }) => Layout;
type DividerKey = (key: string, input: { width: number; ratio: number }) => number;
const load = async () => {
  const path = '../../../src/scripts/split-layout';
  return await import(path) as { splitLayout: SplitLayout; dividerKey: DividerKey };
};

describe('3e-3 · divisor y ancho mínimo (contrato src/scripts/split-layout.ts)', () => {
  test('dos paneles de al menos 360 px aunque se pida una proporción extrema', async () => {
    const { splitLayout } = await load();
    for (const ratio of [0, 0.5, 1]) {
      const view = splitLayout({ width: 1000, ratio, active: 'left' });
      expect(view.split).toBe(true);
      expect(Math.min(view.left, view.right)).toBeGreaterThanOrEqual(360);
      expect(view.left + view.right).toBeLessThanOrEqual(1000);
      expect(view.left + view.right).toBeGreaterThanOrEqual(984);
    }
  });

  test('si no caben, solo se ve el activo a todo el ancho', async () => {
    const { splitLayout } = await load();
    expect(splitLayout({ width: 700, ratio: 0.5, active: 'right' })).toEqual({ split: false, left: 0, right: 700 });
    expect(splitLayout({ width: 700, ratio: 0.5, active: 'left' })).toEqual({ split: false, left: 700, right: 0 });
  });

  test('flechas, Inicio y Fin mueven el divisor sin pasar del mínimo', async () => {
    const { dividerKey, splitLayout } = await load();
    const at = (key: string, ratio = 0.5) => dividerKey(key, { width: 1200, ratio });
    expect(at('ArrowLeft')).toBeLessThan(0.5);
    expect(at('ArrowRight')).toBeGreaterThan(0.5);
    expect(at('a')).toBe(0.5);
    for (const key of ['Home', 'End']) {
      const view = splitLayout({ width: 1200, ratio: at(key), active: 'left' });
      expect(Math.min(view.left, view.right)).toBeGreaterThanOrEqual(360);
      expect(Math.min(view.left, view.right)).toBeLessThanOrEqual(368);
    }
  });

  const all = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? all(`${dir}/${e.name}`) : /\.(svelte|astro)$/.test(e.name) ? [`${dir}/${e.name}`] : []);
  const sources = () => all(ROOT + 'src').map((f) => readFileSync(f, 'utf8'));

  test('hay un separador accesible por teclado y ratón', () => {
    const tag = sources().filter((s) => s.includes('ConversationPane') && s.includes('role="separator"')).map((s) => {
      const at = s.indexOf('role="separator"');
      return s.slice(s.lastIndexOf('<', at), at + 900);
    })[0];
    expect(tag).toBeDefined();
    for (const needed of ['tabindex', 'aria-orientation="vertical"', 'aria-label', 'aria-valuenow', 'aria-valuemin', 'aria-valuemax', 'onkeydown', 'onpointerdown']) {
      expect(tag).toContain(needed);
    }
  });

  test('se montan los dos paneles, cada uno con su lado', () => {
    const joined = sources().join('\n');
    expect(joined).toMatch(/<ConversationPane[^>]*side=(\{'left'\}|"left")/);
    expect(joined).toMatch(/<ConversationPane[^>]*side=(\{'right'\}|"right")/);
  });
});
