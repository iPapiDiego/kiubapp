import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  bus, chat, cleanup, count, deferred, fireAccountReset, flushSync, hooks, lastArgs, log, mediaUi,
  mountPanel, mountSplit, page, resetLog, saverListenerCount, setSaving, wait, windowTarget,
} from '../two-panes-step2-harness';
import { holdSend, pendingUndo } from '../../../src/scripts/undo-send';
import {
  clearChatCalls, showChatCalls, visibleChatCalls,
} from '../../../src/scripts/chat-calls';
import type { AttachmentPickResult, Message, MessagesListResult, ReactionParams, SendTextParams } from '../../../src/types/wa';

const { chatActions } = await import('../../../src/scripts/chat-actions.svelte');

beforeEach(() => {
  mediaUi.dropped = [];
  clearChatCalls();
  cleanup();
});
afterEach(() => {
  mediaUi.dropped = [];
  clearChatCalls();
  cleanup();
});

const sentMessage = (params: SendTextParams): { message: Message } => ({
  message: page(params.client_id.replaceAll('-', '').toUpperCase(), params.chat_jid, {
    from_me: true, text: params.text, status: 'sent',
  }),
});

describe('3e-2 · punto 1: cada acción usa el jid de su controlador (L2)', () => {
  test('envío con respuesta usa el chat del panel aunque cambie el activo a mitad de la espera', async () => {
    const { left, right } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    left.controller.setReply(page('q1', 'a', { from_me: false }));
    const gate = deferred<{ message: Message }>();
    let captured = null as unknown as SendTextParams;
    hooks.sendTextImpl = (params) => {
      captured = params;
      log('send:params', params);
      return gate.promise;
    };
    const sending = left.controller.send('hola');
    expect(captured.chat_jid).toBe('a');
    expect(captured.reply_to).toBe('q1');
    bus.activatePanel('right');
    flushSync();
    gate.resolve(sentMessage(captured));
    await sending;
    await wait();
    expect(count('wa:sendText', (p) => (p as SendTextParams).chat_jid === 'a')).toBe(1);
    expect(count('wa:sendText', (p) => (p as SendTextParams).chat_jid === 'b')).toBe(0);
    expect(left.controller.messages.some((m) => m.text === 'hola' && m.status === 'sent')).toBe(true);
    expect(right.controller.messages.some((m) => m.text === 'hola')).toBe(false);
    expect(left.controller.replyTo).toBeNull();
    expect(right.controller.replyTo).toBeNull();
  });

  test('reacción usa el jid capturado y pinta en su panel tras cambiar el activo', async () => {
    const { left, right } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    const target = left.controller.messages.find((m) => m.id === 'm-a')!;
    const gate = deferred<Record<string, never>>();
    let captured = null as unknown as ReactionParams;
    hooks.reactImpl = (params) => {
      captured = params;
      log('react:params', params);
      return gate.promise;
    };
    left.controller.react(target, '👍');
    expect(captured.chat_jid).toBe('a');
    bus.activatePanel('right');
    flushSync();
    gate.resolve({});
    await wait();
    expect(lastArgs('react:params')?.[0]).toMatchObject({ chat_jid: 'a', message_id: 'm-a' });
    expect(left.controller.messages.find((m) => m.id === 'm-a')?.reactions.some((r) => r.emoji === '👍' && r.from_me)).toBe(true);
    expect(right.controller.messages.find((m) => m.id === 'm-b')?.reactions.length ?? 0).toBe(0);
  });

  test('editar captura el mensaje de su chat y no se pierde al activar el otro panel', async () => {
    const { left } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    const message = page('m1', 'a', { from_me: true, text: 'viejo' });
    chatActions.startEdit(message);
    const gate = deferred<void>();
    let captured: unknown = null;
    hooks.editImpl = (params) => {
      captured = params;
      log('edit:params', params);
      return gate.promise;
    };
    const saving = chatActions.saveEdit('nuevo');
    expect(captured).toMatchObject({ chat_jid: 'a', message_id: 'm1', text: 'nuevo' });
    bus.activatePanel('right');
    flushSync();
    expect(chatActions.editingFor('a')?.id).toBe('m1');
    gate.resolve();
    expect(await saving).toBe(true);
    expect(lastArgs('edit:params')?.[0]).toMatchObject({ chat_jid: 'a', message_id: 'm1' });
    expect(left.controller.chat?.jid).toBe('a');
    expect(chatActions.editing).toBeNull();
  });

  test('adjunto y lote usan el jid del panel aunque cambie el activo en cada espera', async () => {
    const { left, right } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    mediaUi.dropped = [{ batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null }] as never;
    const enqueueGate = deferred<void>();
    const sendGate = deferred<{ message: Message }>();
    hooks.enqueueImpl = () => enqueueGate.promise;
    hooks.sendDroppedImpl = (...args) => {
      const clientId = String(args[5]);
      return sendGate.promise.then(() => ({
        message: page(clientId.replaceAll('-', '').toUpperCase(), String(args[1]), {
          from_me: true, kind: String(args[2]) as Message['kind'], status: 'sent',
        }),
      }));
    };
    const running = left.controller.sendDropped('image');
    await wait(0);
    const enqueue = lastArgs('wa:enqueueDropped')?.[1] as { chatJid: string }[];
    expect(enqueue[0]?.chatJid).toBe('a');
    bus.activatePanel('right');
    flushSync();
    enqueueGate.resolve();
    await wait(0);
    expect(lastArgs('wa:sendDropped')?.[1]).toBe('a');
    bus.activatePanel('left');
    flushSync();
    bus.activatePanel('right');
    flushSync();
    sendGate.resolve({ message: page('x') });
    await running;
    await wait();
    expect(lastArgs('wa:sendDropped')?.[1]).toBe('a');
    expect(left.controller.messages.some((m) => m.from_me && m.kind === 'image')).toBe(true);
    expect(right.controller.messages.some((m) => m.kind === 'image')).toBe(false);
  });

  test('elegir adjunto no pinta en el otro panel si cambia el activo en la espera', async () => {
    const { left, right } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    const gate = deferred<AttachmentPickResult>();
    hooks.pickImpl = () => gate.promise;
    const picking = left.controller.sendMedia('image');
    bus.activatePanel('right');
    flushSync();
    gate.resolve({ files: [{ batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null }], rejected: [], selected: 1 });
    await picking;
    await wait();
    expect(mediaUi.dropped).toHaveLength(1);
    expect(left.controller.actionError).toBe('');
    expect(right.controller.actionError).toBe('');
  });

  test('elegir adjunto guarda el jid capturado al abrir el selector', async () => {
    const { left } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    const gate = deferred<AttachmentPickResult>();
    hooks.pickImpl = () => gate.promise;
    const picking = left.controller.sendMedia('image');
    bus.activatePanel('right');
    flushSync();
    gate.resolve({ files: [{ batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null }], rejected: [], selected: 1 });
    await picking;
    await wait();
    expect(mediaUi.droppedChatJid).toBe('a');
    expect(mediaUi.dropped).toHaveLength(1);
  });

  test('escribiendo apunta al chat de su controlador tras cambiar el activo', async () => {
    const { left } = await mountSplit();
    bus.activatePanel('left');
    flushSync();
    resetLog();
    left.controller.setTyping(true);
    bus.activatePanel('right');
    flushSync();
    left.controller.setTyping(false);
    expect(count('wa:setTyping', (jid, typing) => jid === 'a' && typing === true)).toBe(1);
    expect(count('wa:setTyping', (jid, typing) => jid === 'a' && typing === false)).toBe(1);
    expect(count('wa:setTyping', (jid) => jid === 'b')).toBe(0);
  });
});

describe('3e-2 · punto 2: borradores, caché y outbox compartidos (L2, L6, L7)', () => {
  test('borradores: una sola instancia, se libera con el último panel', async () => {
    const { left, right } = await mountSplit();
    expect(count('drafts:create', () => true)).toBe(1);
    expect(count('draft:start', () => true)).toBe(1);
    left.controller.setDraft('a', 'a medias');
    right.controller.setDraft('b', 'otro');
    expect(left.controller.getDraft('a')).toBe('a medias');
    expect(right.controller.getDraft('b')).toBe('otro');
    resetLog();
    right.stop();
    expect(count('draft:dispose', () => true)).toBe(0);
    left.controller.setDraft('a', 'sigue');
    expect(left.controller.getDraft('a')).toBe('sigue');
    left.stop();
    expect(count('draft:dispose', () => true)).toBe(1);
  });

  test('caché y outbox compartidos: cerrar un panel no pierde fallidos y evita recargar', async () => {
    const { left, right } = await mountSplit();
    bus.closePanel('right');
    right.stop();
    bus.activatePanel('left');
    flushSync();
    resetLog();
    windowTarget.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'disconnected' } }));
    await wait();
    await left.controller.send('falla');
    const failed = left.controller.messages.find((m) => m.text === 'falla');
    expect(failed?.status).toBe('failed');
    resetLog();
    bus.selectConversation(chat('c'));
    await wait();
    expect(left.controller.chat?.jid).toBe('c');
    bus.selectConversation(chat('a'));
    // La caché compartida pinta al instante lo último de «a» antes de refrescar.
    expect(left.controller.messages.some((m) => m.id === 'm-a')).toBe(true);
    await wait();
    expect(left.controller.chat?.jid).toBe('a');
    expect(left.controller.messages.some((m) => m.id === failed!.id && m.status === 'failed')).toBe(true);
  });

  test('cerrar el panel izquierdo conserva el borrador del chat derecho trasladado', async () => {
    const { left, right } = await mountSplit();
    right.controller.setDraft('b', 'borrador derecho');
    bus.closePanel('left');
    await wait();
    expect(left.controller.chat?.jid).toBe('b');
    expect(left.controller.getDraft('b')).toBe('borrador derecho');
  });

  test('cerrar un panel no descarta el texto en espera del otro ni pisa su borrador', async () => {
    const { left, right } = await mountSplit();
    left.controller.setDraft('a', 'antes');
    holdSend('a', 5, () => {}, () => {});
    right.controller.setDraft('b', 'borrador b');
    right.stop();
    expect(pendingUndo('a')).not.toBeNull();
    expect(left.controller.getDraft('a')).toBe('antes');
    left.controller.setDraft('a', 'después');
    expect(left.controller.getDraft('a')).toBe('después');
    expect(left.controller.getDraft('b')).toBe('borrador b');
  });

  test('quitar el último adjunto del panel dueño reavisa el alcance del panel activo', async () => {
    const { left, right } = await mountSplit();
    const file = { batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null };
    mediaUi.dropped = [file];
    mediaUi.droppedChatJid = 'a';
    resetLog();
    right.controller.removeAttachment(file as never);
    expect(count('wa:removeAttachment', () => true)).toBe(0);
    expect(mediaUi.dropped).toHaveLength(1);
    expect(count('wa:clearDropped', () => true)).toBe(0);
    left.controller.removeAttachment(file as never);
    expect(count('wa:removeAttachment', (batch, index) => batch === 'lote' && index === 0)).toBe(1);
    expect(mediaUi.dropped).toHaveLength(0);
    expect(lastArgs('wa:clearDropped')).toEqual([true, undefined, 'b']);
  });

  test('enviar la bandeja desde el panel que no es dueño no envía nada y el dueño reavisa al vaciarla', async () => {
    const { left, right } = await mountSplit();
    mediaUi.dropped = [{ batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null }];
    mediaUi.droppedChatJid = 'a';
    resetLog();
    expect(await right.controller.sendDropped('image')).toBe(false);
    expect(count('wa:enqueueDropped', () => true)).toBe(0);
    expect(await left.controller.sendDropped('image')).toBe(true);
    await wait();
    const enqueue = lastArgs('wa:enqueueDropped')?.[1] as { chatJid: string }[];
    expect(enqueue[0]?.chatJid).toBe('a');
    expect(lastArgs('wa:sendDropped')?.[1]).toBe('a');
    expect(lastArgs('wa:clearDropped')).toEqual([true, undefined, 'b']);
  });

  test('cambio de cuenta invalida los adjuntos fallidos de los dos paneles', async () => {
    await mountSplit();
    resetLog();
    fireAccountReset();
    await wait();
    expect(count('failed:invalidate', () => true)).toBe(2);
  });

  test('el ahorro de memoria conserva los chats de ambos paneles y sigue vivo al cerrar uno', async () => {
    const { left, right } = await mountSplit();
    expect(saverListenerCount()).toBe(1);
    setSaving(true);
    bus.selectConversation(chat('c'));
    await wait();
    bus.selectConversation(chat('b'));
    expect(right.controller.messages[0]?.id).toBe('m-b');
    await wait();
    bus.activatePanel('left');
    flushSync();
    bus.selectConversation(chat('d'));
    await wait();
    bus.selectConversation(chat('a'));
    expect(left.controller.messages[0]?.id).toBe('m-a');
    await wait();
    bus.activatePanel('right');
    flushSync();
    left.stop();
    expect(saverListenerCount()).toBe(1);
    setSaving(false);
    setSaving(true);
    bus.selectConversation(chat('e'));
    await wait();
    bus.selectConversation(chat('b'));
    expect(right.controller.messages[0]?.id).toBe('m-b');
  });
});

describe('3e-2 · punto 3: el mismo chat no se abre dos veces (L3)', () => {
  test('con los dos paneles llenos se enfoca el que ya lo tiene y cerrar izquierdo mueve el derecho', async () => {
    const { left, right } = await mountSplit();
    bus.selectConversation(chat('a'));
    await wait();
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid, bus.activePanel()]).toEqual(['a', 'b', 'left']);
    expect(left.controller.chat?.jid).toBe('a');
    expect(right.controller.chat?.jid).toBe('b');
    bus.openBeside(chat('b'));
    expect(bus.activePanel()).toBe('right');
    bus.openBeside(chat('a'));
    expect(bus.activePanel()).toBe('left');
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid]).toEqual(['a', 'b']);
    bus.closePanel('left');
    await wait();
    expect(bus.panelSelection('left')?.jid).toBe('b');
    expect(bus.panelSelection('right')).toBeNull();
    expect(left.controller.chat?.jid).toBe('b');
    expect(right.controller.chat).toBeNull();
    expect(bus.activePanel()).toBe('left');
  });

  test('un LID y un número con los mismos dígitos son chats distintos', () => {
    bus.selectConversation(chat('123@lid'));
    bus.openBeside(chat('123@s.whatsapp.net'));
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid])
      .toEqual(['123@lid', '123@s.whatsapp.net']);
    expect(bus.activePanel()).toBe('right');
  });

  test('fusión LID→número avisada por el sidecar traslada el panel y conserva cita, borrador y adjuntos', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('111@lid'));
    await wait();
    left.controller.setDraft('111@lid', 'borrador que no se pierde');
    left.controller.setReply(page('q-lid', '111@lid', { from_me: false }));
    mediaUi.dropped = [{ batchId: 'lote', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null }];
    mediaUi.droppedChatJid = '111@lid';
    bus.recordChatMerge('111@lid', { jid: '222@s.whatsapp.net', name: 'Número', kind: 'direct' });
    await wait();
    expect(bus.panelSelection('left')?.jid).toBe('222@s.whatsapp.net');
    expect(left.controller.chat?.jid).toBe('222@s.whatsapp.net');
    expect(left.controller.replyTo?.id).toBe('q-lid');
    expect(left.controller.getDraft('222@s.whatsapp.net')).toBe('borrador que no se pierde');
    expect(mediaUi.droppedChatJid).toBe('222@s.whatsapp.net');
    expect(mediaUi.dropped).toHaveLength(1);
  });

  test('fusión LID→número con el número ya abierto no deja dos paneles con el mismo chat', async () => {
    mountPanel('left');
    bus.selectConversation(chat('111@lid'));
    await wait();
    mountPanel('right');
    bus.openBeside(chat('222@s.whatsapp.net'));
    await wait();
    bus.recordChatMerge('111@lid', { jid: '222@s.whatsapp.net', name: 'Número', kind: 'direct' });
    await wait();
    expect(bus.panelSelection('left')?.jid).toBe('222@s.whatsapp.net');
    expect(bus.panelSelection('right')).toBeNull();
    expect(bus.activePanel()).toBe('left');
  });

  test('reconcileOpenPanels no cierra canales, grupos de comunidad ni personas sin conversación', async () => {
    bus.selectConversation(chat('canal@newsletter'));
    bus.openBeside(chat('grupo@g.us'));
    bus.reconcileOpenPanels(['a', 'b']);
    bus.reconcileOpenPanels(['a']);
    expect([bus.panelSelection('left')?.jid, bus.panelSelection('right')?.jid])
      .toEqual(['canal@newsletter', 'grupo@g.us']);
  });

  test('reconcileOpenPanels solo cierra un chat que estuvo en la lista y desapareció', async () => {
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    bus.reconcileOpenPanels(['a', 'b']);
    bus.reconcileOpenPanels(['a']);
    await wait();
    expect(bus.panelSelection('left')?.jid).toBe('a');
    expect(bus.panelSelection('right')).toBeNull();
  });

  test('borrar un LID abierto y aparecer otro número a la vez cierra el panel y no le pasa el borrador', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('444@lid'));
    await wait();
    left.controller.setDraft('444@lid', 'borrador de Ana');
    bus.reconcileOpenPanels(['444@lid']);
    bus.reconcileOpenPanels(['555@s.whatsapp.net']);
    await wait();
    expect(bus.panelSelection('left')).toBeNull();
    expect(left.controller.chat).toBeNull();
    expect(left.controller.getDraft('555@s.whatsapp.net')).toBe('');
  });

  test('actualizar los datos de un chat abierto cambia su panel sin activarlo', async () => {
    const { left, right } = await mountSplit();
    resetLog();
    bus.refreshOpenConversations([
      { jid: 'a', name: 'Ana', kind: 'direct', archived: true },
      { jid: 'b', name: 'Grupo B', kind: 'group', archived: false },
    ]);
    await wait();
    expect(bus.activePanel()).toBe('right');
    expect(right.controller.chat).toMatchObject({ jid: 'b', name: 'Grupo B', kind: 'group', archived: false });
    expect(left.controller.chat).toMatchObject({ jid: 'a', name: 'Ana', kind: 'direct', archived: true });
    expect(count('wa:messagesList', () => true)).toBe(0);
  });
});

describe('3e-2 · punto 7: llamadas de chats visibles (L7)', () => {
  test('el panel izquierdo no pierde sus llamadas aunque el derecho pase por más de 8 chats', async () => {
    await mountSplit();
    const leftCalls = [{ id: 'la' }] as never;
    showChatCalls('a', leftCalls);
    for (let i = 0; i < 12; i += 1) {
      const jid = `r${i}`;
      bus.selectConversation(chat(jid));
      await wait(0);
      showChatCalls(jid, [{ id: `l${i}` }] as never);
    }
    expect(bus.panelSelection('left')?.jid).toBe('a');
    expect(visibleChatCalls('a')).toEqual(leftCalls);
    expect(visibleChatCalls('r11')).toEqual([{ id: 'l11' }] as never);
  });

  test('bloquear y cambiar de cuenta vacían las llamadas retenidas', async () => {
    await mountSplit();
    showChatCalls('a', [{ id: 'la' }] as never);
    showChatCalls('b', [{ id: 'lb' }] as never);
    windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    expect(visibleChatCalls('a')).toEqual([]);
    expect(visibleChatCalls('b')).toEqual([]);
    cleanup();
    await mountSplit();
    showChatCalls('a', [{ id: 'la2' }] as never);
    hooks.accountListener!({ type: 'reset', generation: 3 });
    expect(visibleChatCalls('a')).toEqual([]);
  });
});


await import('./controller-panels.cases');
