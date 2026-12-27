/** «Escribir aquí» (swapPanels) conserva borrador, cita, edición, adjuntos, texto en espera y lectura. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  attachment, bus, chat, chatActions, composer, emit, msg, reset, sent, setDroppedFor, setPlatform,
  split, wait, type Mounted,
} from '../two-panes-ui/panes';

const { pendingUndo, undoSend } = await import('../../../src/scripts/undo-send');

afterEach(async () => {
  localStorage.setItem('undo-send', 'off');
  setPlatform('macos');
  chatActions.cancelEdit();
  setDroppedFor(null, []);
  await reset();
});

const list = (panel: Mounted) => panel.props('MessageList');

describe('intercambio de paneles', () => {
  test('conserva borrador, cita, edición y adjuntos de los dos chats sin cruzar nada', async () => {
    const { left, right } = await split();
    composer(left).onchange('borrador de a');
    composer(right).onchange('borrador de b');
    list(left).onreply(msg('m-a', 'a'));
    list(right).onreply(msg('m-b', 'b'));
    setDroppedFor('a', [attachment('lote-a')]);
    chatActions.startEdit(msg('mio-a', 'a', { from_me: true }));
    await wait(30);
    expect([composer(left).getDraft(), composer(right).getDraft()]).toEqual(['borrador de a', 'borrador de b']);
    expect([composer(left).editing?.id, composer(right).editing ?? null]).toEqual(['mio-a', null]);

    bus.swapPanels();
    await wait(40);
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid]).toEqual(['b', 'a']);
    expect(bus.activePanel()).toBe('left');
    expect([composer(left).chatJid, composer(right).chatJid]).toEqual(['b', 'a']);
    expect([composer(left).getDraft(), composer(right).getDraft()]).toEqual(['borrador de b', 'borrador de a']);
    expect([composer(left).editing ?? null, composer(right).editing?.id]).toEqual([null, 'mio-a']);
    expect([composer(left).droppedFiles.length, composer(right).droppedFiles.length]).toEqual([0, 1]);
    expect([left.props('UndoSendBar').jid, right.props('UndoSendBar').jid]).toEqual(['b', 'a']);
    // Al salir de la edición, la cita de «a» sigue en su chat.
    chatActions.cancelEdit();
    await wait(20);
    expect([composer(left).reply?.id, composer(right).reply?.id]).toEqual(['m-b', 'm-a']);
  });

  test('conserva el texto en espera de «Deshacer envío» y deshacerlo tras el intercambio', async () => {
    localStorage.setItem('undo-send', '5');
    const { left, right } = await split();
    composer(right).onsend('en espera');
    await wait(40);
    expect(sent('wa_send_text')).toHaveLength(0);
    expect(pendingUndo('b')).not.toBeNull();

    bus.swapPanels();
    await wait(40);
    expect(pendingUndo('b')).not.toBeNull();
    expect(undoSend('b')).toBe(true);
    await wait(40);
    expect(composer(left).getDraft()).toBe('en espera');
    expect(composer(left).chatJid).toBe('b');
    const messages = left.props('MessageList').messages as { text: string | null }[];
    expect(messages.some((message) => message.text === 'en espera')).toBe(false);
  });

  test('conserva la lectura pendiente del chat inactivo y solo marca al activarlo', async () => {
    const { left } = await split();
    const read = (jid: string) => sent('wa_mark_read').filter((i) => i.args.chatJid === jid).length;
    const before = read('a');
    emit('wa://message-upsert', { message: msg('nuevo-a', 'a'), live: true });
    await wait(30);
    expect(read('a')).toBe(before);
    bus.swapPanels();
    await wait(40);
    // «a» sigue en el panel derecho, ahora inactivo: no se marca todavía.
    expect(read('a')).toBe(before);
    bus.activatePanel('right');
    await wait(40);
    expect(read('a')).toBe(before + 1);
    expect(left.props('Composer').chatJid).toBe('b');
  });
});
