/** SPLIT_WRITE = false: el panel derecho es de solo lectura y «Escribir aquí» los cambia de lado. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  attachment, bus, chatActions, composer, invokes, mediaUi, messageSelection, msg, reset,
  setDroppedFor, setPlatform, split, wait,
} from '../two-panes-ui/panes';

afterEach(async () => {
  setPlatform('macos');
  chatActions.cancelEdit();
  mediaUi.dragging = false;
  setDroppedFor(null, []);
  await reset();
});

describe('SPLIT_WRITE desactivado', () => {
  test('el derecho no tiene cuadro, es solo lectura y no reacciona, responde, edita ni suelta', async () => {
    const { left, right } = await split();
    expect(composer(left).chatJid).toBe('a');
    expect(right.props('Composer')).toBeNull();
    expect(left.props('MessageList').readOnly).toBe(false);
    expect(right.props('MessageList').readOnly).toBe(true);

    const before = invokes.filter((i) => i.cmd === 'wa_react').length;
    right.props('MessageList').onreact(msg('m-b', 'b'), '👍');
    right.props('MessageList').onreply(msg('m-b', 'b'));
    await wait();
    expect(invokes.filter((i) => i.cmd === 'wa_react')).toHaveLength(before);
    expect(right.props('Composer')).toBeNull();

    chatActions.startEdit(msg('m-b', 'b', { from_me: true }));
    await wait();
    expect(right.props('Composer')).toBeNull();
    expect(left.props('Composer').editing ?? null).toBeNull();
    chatActions.cancelEdit();

    messageSelection.start('b');
    await wait();
    expect(right.props('SelectionBar')?.canForward).toBe(false);
    expect(left.props('SelectionBar')).toBeNull();
    messageSelection.clear();

    setDroppedFor('b', [attachment('lote-b')]);
    mediaUi.dragging = true;
    await wait();
    expect(right.shown('DropOverlay')).toHaveLength(0);
    expect(left.shown('DropOverlay')).toHaveLength(1);
    mediaUi.dragging = false;
  });

  test('«Escribir aquí» intercambia los chats y deja el editable a la izquierda y activo', async () => {
    const { left, right } = await split();
    const button = right.shown('button').find((n) => n.get('aria-label') === 'Escribir aquí');
    expect(button).toBeDefined();
    button!.get('onclick')({});
    await wait(40);
    expect(bus.panelSelection('left')?.jid).toBe('b');
    expect(bus.panelSelection('right')?.jid).toBe('a');
    expect(bus.activePanel()).toBe('left');
    expect(composer(left).chatJid).toBe('b');
    expect(right.props('Composer')).toBeNull();
    expect(right.props('MessageList').readOnly).toBe(true);
    expect(right.shown('button').filter((n) => n.get('aria-label') === 'Escribir aquí')).toHaveLength(1);
  });

  test('con el derecho activo, el marcado de leído sigue siendo del derecho', async () => {
    await split();
    expect(bus.activePanel()).toBe('right');
    expect(bus.panelSelection('right')?.jid).toBe('b');
  });
});
