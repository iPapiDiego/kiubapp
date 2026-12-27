/** SplitView real: sin chat, un chat, dos chats, cerrar uno y ventana estrecha. */
import { afterEach, describe, expect, test } from 'bun:test';
import { bus, chat, mount, reset, setPlatform, wait, type Mounted } from '../two-panes-ui/panes';

const stops: (() => void)[] = [];
const win = window as unknown as { innerWidth: number };

async function open(): Promise<Mounted> {
  const view = await mount('src/components/whatsapp/conversation/SplitView.svelte', {});
  stops.push(view.stop);
  await wait();
  return view;
}

const root = (view: Mounted) => view.find('div').find((n) =>
  n.names.includes('class') && String(n.get('class')).includes('split-view'))!;
const slot = (view: Mounted, side: 'left' | 'right') => view.shown('div').find((n) =>
  n.get('data-panel-slot') === side);
const divider = (view: Mounted) => view.shown('div').find((n) => n.get('role') === 'separator');

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) stop();
  win.innerWidth = 1200;
  setPlatform('macos');
  await reset();
});

describe('SplitView real · un solo panel y colocación', () => {
  test('sin chat el panel no ocupa ni tapa la conversación vacía', async () => {
    win.innerWidth = 1200;
    await reset();
    const view = await open();
    expect(root(view).get('data-split')).toBe('false');
    expect(root(view).get('class')).toContain('pointer-events-none');
    expect(slot(view, 'left')?.get('style')).toBeUndefined();
    expect(slot(view, 'left')?.get('hidden')).toBe(false);
    expect(slot(view, 'right')).toBeUndefined();
    expect(divider(view)).toBeUndefined();
    expect(view.shown('ConversationPane').length).toBe(1);
    expect(view.shown('MediaViewer')).toHaveLength(0);
  });

  test('un chat ocupa el 100 % sin estilo de ancho y data-split=false', async () => {
    win.innerWidth = 1200;
    await reset();
    const view = await open();
    bus.selectConversation(chat('a'));
    await wait();
    expect(root(view).get('data-split')).toBe('false');
    expect(root(view).get('class')).not.toContain('pointer-events-none');
    expect(slot(view, 'left')?.get('style')).toBeUndefined();
    expect(slot(view, 'left')?.get('class')).toContain('flex-1');
    expect(slot(view, 'left')?.get('hidden')).toBe(false);
    expect(slot(view, 'right')).toBeUndefined();
    expect(divider(view)).toBeUndefined();
    expect(view.shown('ConversationPane').map((n) => n.get('side'))).toEqual(['left']);
    expect(view.shown('MediaViewer')).toHaveLength(1);
  });

  test('dos chats se reparten con el divisor y cerrar uno vuelve al 100 %', async () => {
    win.innerWidth = 1200;
    await reset();
    const view = await open();
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    await wait();
    expect(root(view).get('data-split')).toBe('true');
    expect(slot(view, 'left')?.get('style')).toBe('width: 594px');
    expect(slot(view, 'right')?.get('style')).toBe('width: 594px');
    expect([slot(view, 'left')?.get('hidden'), slot(view, 'right')?.get('hidden')]).toEqual([false, false]);
    expect(view.shown('ConversationPane').map((n) => n.get('side'))).toEqual(['left', 'right']);
    expect(divider(view)).toBeDefined();

    bus.closePanel('right');
    await wait();
    expect(root(view).get('data-split')).toBe('false');
    expect(slot(view, 'left')?.get('style')).toBeUndefined();
    expect(slot(view, 'left')?.get('class')).toContain('flex-1');
    expect(slot(view, 'right')).toBeUndefined();
    expect(divider(view)).toBeUndefined();
    expect(view.shown('ConversationPane').map((n) => n.get('side'))).toEqual(['left']);

    bus.openBeside(chat('b'));
    await wait();
    expect(root(view).get('data-split')).toBe('true');
    bus.closePanel('left');
    await wait();
    expect(bus.panelSelection('left')?.jid).toBe('b');
    expect(bus.panelSelection('right')).toBeNull();
    expect(root(view).get('data-split')).toBe('false');
    expect(slot(view, 'left')?.get('style')).toBeUndefined();
    expect(slot(view, 'right')).toBeUndefined();
  });

  test('ventana estrecha: solo el activo, oculto sin desmontar, y al ensanchar vuelven los dos', async () => {
    win.innerWidth = 700;
    await reset();
    const view = await open();
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    await wait();
    expect(root(view).get('data-split')).toBe('false');
    expect([slot(view, 'left')?.get('hidden'), slot(view, 'right')?.get('hidden')]).toEqual([true, false]);
    expect(slot(view, 'right')?.get('style')).toBe('width: 700px');
    expect(slot(view, 'left')?.get('style')).toBe('width: 0px');
    expect(view.shown('ConversationPane').map((n) => n.get('side'))).toEqual(['left', 'right']);
    expect(divider(view)).toBeUndefined();

    bus.activatePanel('left');
    await wait();
    expect([slot(view, 'left')?.get('hidden'), slot(view, 'right')?.get('hidden')]).toEqual([false, true]);
    expect(slot(view, 'left')?.get('style')).toBe('width: 700px');
    expect(slot(view, 'right')?.get('style')).toBe('width: 0px');
    expect(view.shown('ConversationPane').map((n) => n.get('side'))).toEqual(['left', 'right']);
  });
});
