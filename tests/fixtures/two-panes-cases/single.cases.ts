import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chat, cleanup, count, lastArgs, mountPanel, page, resetLog, wait, windowTarget,
} from '../two-panes-harness';
import { currentConversation, selectConversation } from '../../../src/scripts/conversation-bus';
import { dropSends, holdSend, pendingUndo } from '../../../src/scripts/undo-send';
import {
  clearLinkPreviewSession, setOutgoingLinkPreview, takeOutgoingLinkPreview,
} from '../../../src/scripts/link-preview-session';

beforeEach(cleanup);
afterEach(() => { dropSends(); clearLinkPreviewSession(); cleanup(); });

// Deben pasar antes y después de 3e (L6: con un solo panel todo es igual).
describe('3e · con un solo panel nada cambia', () => {
  test('abrir, cambiar y cerrar chat hace lo mismo que hoy', async () => {
    const panel = mountPanel();
    selectConversation(chat('a'));
    await wait(5);
    expect(currentConversation()?.jid).toBe('a');
    expect(panel.controller.chat?.jid).toBe('a');
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
    resetLog();
    selectConversation(chat('b'));
    await wait(5);
    expect(panel.controller.chat?.jid).toBe('b');
    expect(count('draft:flush', (jid) => jid === 'a')).toBe(1);
    expect(count('media:clearMediaUi')).toBe(1);
    expect(lastArgs('notif:setActiveChat')).toEqual(['b']);
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(1);
    selectConversation(null);
    expect(panel.controller.chat).toBeNull();
    expect(lastArgs('notif:setActiveChat')).toEqual([null]);
  });

  test('enviar, recibir y bloquear siguen igual', async () => {
    const panel = mountPanel();
    selectConversation(chat('a'));
    await wait(5);
    resetLog();
    await panel.controller.send('hola');
    panel.events.upsertIncoming(page('nuevo', 'a'));
    await wait(5);
    expect(lastArgs('wa:sendText')?.[0]).toMatchObject({ chat_jid: 'a', text: 'hola' });
    expect(count('wa:markRead', (jid) => jid === 'a')).toBe(1);
    windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    expect(panel.controller.chat).toBeNull();
    expect(currentConversation()).toBeNull();
  });

  test('desmontar el único panel descarta lo retenido', () => {
    const panel = mountPanel();
    selectConversation(chat('a'));
    holdSend('a', 5, () => {}, () => {});
    panel.stop();
    expect(pendingUndo('a')).toBeNull();
  });

  test('la vista previa del enlace se entrega una vez a su chat', () => {
    const preview = { url: 'https://uno.example', token: 't' } as never;
    setOutgoingLinkPreview('a', preview);
    expect(takeOutgoingLinkPreview('a', 'https://uno.example')).toMatchObject({ token: 't' });
    expect(takeOutgoingLinkPreview('a', 'https://uno.example')).toBeNull();
  });
});
