import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chat, cleanup, page, wait } from '../two-panes-harness';
import { compileComponent } from '../svelte-script-harness';
import { detectPlatform } from '../../../src/lib/platform';
import { selectConversation } from '../../../src/scripts/conversation-bus';
import {
  clearLinkPreviewSession, setOutgoingLinkPreview, takeOutgoingLinkPreview,
} from '../../../src/scripts/link-preview-session';
import { showChatCalls, visibleChatCalls } from '../../../src/scripts/chat-calls';

// Importación dinámica: el compilador de runas se registra al cargar el arnés.
const { chatActions } = await import('../../../src/scripts/chat-actions.svelte');
const { forwarding } = await import('../../../src/scripts/forward.svelte');
const { messageSelection } = await import('../../../src/scripts/message-selection.svelte');

const dummy = 'data:text/javascript,export default {}';
const dialogs = ['../../ui/Icon.svelte', './DeleteDialog.svelte', './ForwardDialog.svelte',
  './InfoDialog.svelte', './PinDialog.svelte'];
const mountLayer = await compileComponent<Record<string, unknown>>(
  'src/components/whatsapp/conversation/MessageActionsLayer.svelte', 'chatJid',
  Object.fromEntries(dialogs.map((name) => [name, dummy])),
);
const layer = (jid: string) => mountLayer({ chatJid: jid, messages: [], reply: null, pinnedId: null });

const stops: (() => void)[] = [];
function open(jid: string): void { const mounted = layer(jid); stops.push(() => mounted.stop()); }

function selectShortcut(): void {
  const mac = detectPlatform() === 'macos';
  window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
    key: 's', shiftKey: true, altKey: false, metaKey: mac, ctrlKey: !mac,
  }));
}

beforeEach(cleanup);
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  chatActions.reset(); forwarding.reset(); messageSelection.clear(); clearLinkPreviewSession();
  cleanup();
});

describe('3e · acciones de mensaje con dos paneles (L2)', () => {
  test('el segundo panel no borra la selección, la edición ni el reenvío del primero', () => {
    open('a');
    messageSelection.start('a');
    chatActions.startEdit(page('m1', 'a', { from_me: true }));
    forwarding.open([page('m1', 'a')]);
    open('b');
    expect(messageSelection.chat).toBe('a');
    expect(chatActions.editing?.id).toBe('m1');
    expect(forwarding.request?.messages[0]?.id).toBe('m1');
  });

  test('una edición solo la ve el compositor de su chat', () => {
    const actions = chatActions as typeof chatActions & { editingFor(jid: string): unknown };
    chatActions.startEdit(page('m1', 'a', { from_me: true }));
    expect(actions.editingFor('a')).toMatchObject({ id: 'm1' });
    expect(actions.editingFor('b')).toBeNull();
  });

  test('el atajo de seleccionar actúa solo en el panel activo', async () => {
    selectConversation(chat('a'));
    open('a');
    open('b');
    await wait();
    selectShortcut();
    expect(messageSelection.chat).toBe('a');
  });
});

describe('3e · estado global por chat (L1, L2)', () => {
  const preview = (name: string) => ({
    url: `https://${name}.example`, domain: `${name}.example`, title: name, description: '', token: name,
  }) as never;

  test('la vista previa del enlace de un panel no pisa la del otro', () => {
    setOutgoingLinkPreview('a', preview('uno'));
    setOutgoingLinkPreview('b', preview('dos'));
    expect(takeOutgoingLinkPreview('b', 'https://dos.example')).toMatchObject({ token: 'dos' });
    expect(takeOutgoingLinkPreview('a', 'https://uno.example')).toMatchObject({ token: 'uno' });
  });

  test('cada conversación conserva sus llamadas', () => {
    const byChat = visibleChatCalls as (jid: string) => readonly unknown[];
    showChatCalls('a', [{ id: 'la' } as never]);
    showChatCalls('b', [{ id: 'lb' } as never]);
    expect(byChat('a')).toEqual([{ id: 'la' }]);
    expect(byChat('b')).toEqual([{ id: 'lb' }]);
  });
});
