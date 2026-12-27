/** Intercambio atómico con controladores reales: nunca dos paneles con el mismo chat. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  bus, chat, cleanup, mediaUi, mountSplit, page, wait,
} from '../two-panes-step2-harness';
import { pendingUndo } from '../../../src/scripts/undo-send';

beforeEach(cleanup);
afterEach(cleanup);

describe('swapPanels con dos controladores reales', () => {
  test('los dos controladores cambian a la vez, nunca se ven iguales y conservan cita y adjuntos', async () => {
    const { left, right } = await mountSplit();
    left.controller.setReply(page('q-a', 'a'));
    right.controller.setReply(page('q-b', 'b'));
    mediaUi.dropped = [{ batchId: 'lote-a', index: 0, name: 'a.png', kind: 'image', size: 1, preview: null }];
    mediaUi.droppedChatJid = 'a';
    const seen: [string | null, string | null][] = [];
    const offL = bus.onPanelChange('left', () => seen.push([left.controller.chat?.jid ?? null, right.controller.chat?.jid ?? null]));
    const offR = bus.onPanelChange('right', () => seen.push([left.controller.chat?.jid ?? null, right.controller.chat?.jid ?? null]));
    const offA = bus.onActivePanelChange(() => seen.push([left.controller.chat?.jid ?? null, right.controller.chat?.jid ?? null]));
    bus.swapPanels();
    await wait();
    offL(); offR(); offA();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(([l, r]) => l === 'b' && r === 'a')).toBe(true);
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid]).toEqual(['b', 'a']);
    expect([left.controller.chat?.jid, right.controller.chat?.jid]).toEqual(['b', 'a']);
    expect([left.controller.replyTo?.id, right.controller.replyTo?.id]).toEqual(['q-b', 'q-a']);
    expect(mediaUi.dropped).toHaveLength(1);
    expect(mediaUi.droppedChatJid).toBe('a');
    expect(pendingUndo('a')).toBeNull();
    // El texto en espera del chat que se mueve sigue ahí (la retención es por chat).
    const { holdSend } = await import('../../../src/scripts/undo-send');
    holdSend('a', 5, () => {}, () => {});
    bus.swapPanels();
    await wait();
    expect(pendingUndo('a')).not.toBeNull();
    expect([left.controller.chat?.jid, right.controller.chat?.jid]).toEqual(['a', 'b']);
    expect([left.controller.replyTo?.id, right.controller.replyTo?.id]).toEqual(['q-a', 'q-b']);
  });
});
