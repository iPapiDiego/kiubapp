import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  chat, cleanup, count, flushSync, lastArgs, mountPanel, mountSplit, page, panels, resetLog,
  wait, windowTarget,
} from '../two-panes-harness';
import { selectConversation, currentConversation } from '../../../src/scripts/conversation-bus';
import { holdSend, pendingUndo, dropSends } from '../../../src/scripts/undo-send';

// Importación dinámica: el compilador de runas se registra al cargar el arnés.
const { mediaUi } = await import('../../../src/scripts/conversation-media-state.svelte');

const sent = (): { chat_jid: string; text: string } | undefined =>
  lastArgs('wa:sendText')?.[0] as { chat_jid: string; text: string } | undefined;

beforeEach(cleanup);
afterEach(() => { dropSends(); mediaUi.dropped = []; cleanup(); });

describe('3e · abrir al lado (L1, L3)', () => {
  test('el segundo chat se abre a la derecha sin mover el primero', async () => {
    const { left, right } = await mountSplit();
    expect(left.controller.chat?.jid).toBe('a');
    expect(right.controller.chat?.jid).toBe('b');
    expect(panels.activePanel()).toBe('right');
    expect(currentConversation()?.jid).toBe('b');
  });

  test('pedir al lado el chat ya abierto lo enfoca y no lo duplica', async () => {
    const left = mountPanel('left');
    selectConversation(chat('a'));
    const right = mountPanel('right');
    panels.openBeside(chat('a'));
    await wait(5);
    expect(right.controller.chat).toBeNull();
    expect(left.controller.chat?.jid).toBe('a');
    expect(panels.activePanel()).toBe('left');
  });

  test('la lista abre en el panel activo; si ya está en el otro, lo enfoca', async () => {
    const { left, right } = await mountSplit();
    selectConversation(chat('c'));
    await wait(5);
    expect([left.controller.chat?.jid, right.controller.chat?.jid]).toEqual(['a', 'c']);
    selectConversation(chat('a'));
    await wait(5);
    expect([left.controller.chat?.jid, right.controller.chat?.jid]).toEqual(['a', 'c']);
    expect(panels.activePanel()).toBe('left');
  });
});

describe('3e · nada se cruza (L2)', () => {
  test('cada panel envía a su chat, esté o no activo', async () => {
    const { left, right } = await mountSplit();
    await left.controller.send('para a');
    await wait(5);
    expect(sent()).toMatchObject({ chat_jid: 'a', text: 'para a' });
    await right.controller.send('para b');
    await wait(5);
    expect(sent()).toMatchObject({ chat_jid: 'b', text: 'para b' });
    expect(left.controller.messages.some((m) => m.text === 'para b')).toBe(false);
    expect(right.controller.messages.some((m) => m.text === 'para a')).toBe(false);
  });

  test('montar el segundo panel no borra el borrador del primero', async () => {
    const left = mountPanel('left');
    selectConversation(chat('a'));
    left.controller.setDraft('a', 'a medias');
    const right = mountPanel('right');
    panels.openBeside(chat('b'));
    right.controller.setDraft('b', 'otro');
    expect(left.controller.getDraft('a')).toBe('a medias');
    expect(right.controller.getDraft('b')).toBe('otro');
  });

  test('con adjuntos preparados en un panel, activar o cambiar el otro no los descarta', async () => {
    const { right } = await mountSplit();
    panels.activatePanel('left');
    mediaUi.dropped = [{ batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1 } as never];
    resetLog();
    panels.activatePanel('right');
    selectConversation(chat('c'));
    await wait(5);
    expect(right.controller.chat?.jid).toBe('c');
    expect(mediaUi.dropped).toHaveLength(1);
    expect(count('media:clearMediaUi')).toBe(0);
    expect(count('media:clearDropped')).toBe(0);
    // Rust vacía el lote si cambia el chat de su alcance: debe seguir en «a».
    expect(count('wa:clearDropped', (_active, batch, jid) => batch === undefined && jid !== 'a')).toBe(0);
  });
});

describe('3e · leídos y avisos (L5)', () => {
  test('un mensaje en el panel no activo no se marca; al activarlo, sí', async () => {
    const { left } = await mountSplit();
    resetLog();
    left.events.upsertIncoming(page('nuevo', 'a'));
    await wait(5);
    expect(count('wa:markRead')).toBe(0);
    panels.activatePanel('left');
    flushSync();
    await wait(5);
    expect(count('wa:markRead', (jid) => jid === 'a')).toBe(1);
    expect(count('wa:markRead', (jid) => jid === 'b')).toBe(0);
  });

  test('los avisos se callan solo para el chat del panel activo, también tras cambiar de vista', async () => {
    await mountSplit();
    expect(lastArgs('notif:setActiveChat')).toEqual(['b']);
    windowTarget.dispatchEvent(new Event('shell-view-changed'));
    expect(lastArgs('notif:setActiveChat')).toEqual(['b']);
    panels.activatePanel('left');
    flushSync();
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
    windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
  });
});

describe('3e · cerrar, bloquear y coste (L6, L7)', () => {
  test('cerrar un panel no descarta el envío retenido del otro', async () => {
    const { right } = await mountSplit();
    holdSend('a', 5, () => {}, () => {});
    panels.closePanel('right');
    right.stop();
    expect(pendingUndo('a')).not.toBeNull();
    expect(panels.activePanel()).toBe('left');
    expect(lastArgs('notif:setActiveChat')).toEqual(['a']);
  });

  test('bloquear vacía los dos paneles', async () => {
    const { left, right } = await mountSplit();
    windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    flushSync();
    expect([left.controller.chat, right.controller.chat]).toEqual([null, null]);
    expect([panels.panelSelection('left'), panels.panelSelection('right')]).toEqual([null, null]);
  });

  test('la presencia propia se escucha una sola vez', async () => {
    resetLog();
    await mountSplit();
    expect(count('presence:start')).toBe(1);
  });
});
