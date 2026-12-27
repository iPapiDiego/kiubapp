/** Fallo 1: ChatMenuHost y ContextMenu reales, cerrando el menú antes de ejecutar la opción. */
import { afterEach, describe, expect, test } from 'bun:test';
import { mount, wait } from '../two-panes-ui/mount';
import { compileComponent } from '../svelte-script-harness';

const bus = await import('../../../src/scripts/conversation-bus');
const { openChatMenu, closeChatMenu } = await import('../../../src/scripts/chat-menu.svelte');

const DUMMY = 'data:text/javascript,export default function Dummy() {}';
const contextMenu = await compileComponent<Record<string, unknown>>(
  'src/components/ui/ContextMenu.svelte',
  '({ activate, close })',
  { './Icon.svelte': DUMMY },
);

const row = {
  jid: 'b', name: 'Beatriz', kind: 'direct', unread: 0, pinned: false, muted: false,
  archived: false, last_message: null,
} as any;

let host: { stop(): void } | null = null;
let menu: { stop(): void } | null = null;

afterEach(() => {
  closeChatMenu();
  menu?.stop();
  menu = null;
  host?.stop();
  host = null;
  bus.resetConversationPanels();
});

async function openRealMenu(target = row, onopen = (): void => {}): Promise<any> {
  const view = await mount('src/components/whatsapp/ChatMenuHost.svelte', {});
  host = view;
  openChatMenu({ chat: target, x: 1, y: 1, photo: false, onopen });
  await wait();
  const props = view.props('ContextMenu');
  const instance = contextMenu({
    open: props.open, x: props.x, y: props.y, items: props.items, label: props.label,
    onclose: props.onclose,
  });
  menu = instance;
  return { view, props, instance };
}

describe('v160 · Abrir al lado desde el menú del chat', () => {
  test('el menú real cierra primero y después ejecuta «Abrir al lado» sin leer un chat nulo', async () => {
    bus.selectConversation({ jid: 'a', name: 'Ana', kind: 'direct' });
    const { props, instance } = await openRealMenu();
    const item = props.items.find((entry: any) => entry.label === 'Abrir al lado');
    expect(item).toBeDefined();
    // Mismo orden que ContextMenu.activate: close() (que cierra el menú del host) y onselect().
    instance.read().activate(item, {});
    expect(bus.panelSelection('right')?.jid).toBe('b');
    expect(bus.panelSelection('left')?.jid).toBe('a');
  });

  test('las demás opciones que capturan datos del chat siguen funcionando tras cerrar', async () => {
    let opened = 0;
    const { props, instance } = await openRealMenu(row, () => { opened += 1; });
    const item = props.items.find((entry: any) => entry.id === 'open');
    expect(item).toBeDefined();
    instance.read().activate(item, {});
    expect(opened).toBe(1);
  });
});
