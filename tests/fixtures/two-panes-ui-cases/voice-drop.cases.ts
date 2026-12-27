import { afterEach, describe, expect, test } from 'bun:test';
import { attachment, bus, chat, composer, emit, msg, reset, sent, setDroppedFor, split, wait, type Mounted } from '../two-panes-ui/panes';

afterEach(reset);

// Abrir un chat ya manda cancelar en la grabadora: solo cuenta lo posterior a empezar.
let before = 0;
const cancels = () => sent('wa_voice_cancel').length - before;
async function recordingInLeft() {
  const panes = await split();
  await composer(panes.left).voice.start();
  await wait(30);
  before = sent('wa_voice_cancel').length;
  return panes;
}

describe('3e-4 · una grabación a la vez, hacia el chat donde empezó', () => {
  test('solo el panel que grabó la ve y el otro no puede empezar ni cancelar', async () => {
    const { left, right } = await recordingInLeft();
    expect(sent('wa_voice_start').map((i) => i.args.chatJid)).toEqual(['a']);
    expect(composer(left).voice.active).toBe(true);
    expect(composer(right).voice.active).toBe(false);
    await composer(right).voice.start();
    composer(right).voice.cancel();
    await wait();
    expect(sent('wa_voice_start')).toHaveLength(1);
    expect(cancels()).toBe(0);
    expect(composer(left).voice.active).toBe(true);
  });

  test('cambiar de panel no la cancela y Rust sabe de qué chat es', async () => {
    await recordingInLeft();
    bus.activatePanel('left');
    await wait();
    bus.activatePanel('right');
    await wait(30);
    expect(cancels()).toBe(0);
    expect(sent('wa_set_active_chat').at(-1)!.args).toEqual({ chatJid: 'b', voiceChatJid: 'a' });
  });

  test('cambiar de chat en el otro panel no la toca', async () => {
    const { left } = await recordingInLeft();
    bus.selectConversation(chat('c'));
    await wait(30);
    expect(cancels()).toBe(0);
    expect(composer(left).voice.active).toBe(true);
  });

  test('cerrar el otro panel tampoco', async () => {
    const { left } = await recordingInLeft();
    bus.closePanel('right');
    await wait(30);
    expect(cancels()).toBe(0);
    expect(composer(left).voice.active).toBe(true);
  });

  test('enviada con el otro panel activo, lleva la cita de su chat y la burbuja no salta', async () => {
    const { left, right } = await split();
    left.props('MessageList').onreply(msg('cita-a', 'a'));
    right.props('MessageList').onreply(msg('cita-b', 'b'));
    await composer(left).voice.start();
    await wait(30);
    bus.activatePanel('right');
    await composer(left).voice.send();
    await wait(30);
    expect(sent('wa_voice_send')).toHaveLength(1);
    expect(sent('wa_voice_send')[0]!.args.replyTo).toBe('cita-a');
    expect(right.props('MessageList').messages.every((m: any) => m.chat_jid === 'b')).toBe(true);
    expect(composer(right).reply?.id).toBe('cita-b');
  });
});

describe('3e-4 · el archivo lo recibe el panel bajo el puntero', () => {
  // Izquierdo: x 340–840; derecho: x 840–1340 (píxeles CSS de la ventana).
  const hover = async (x: number) => { emit('wa://drag-state', { active: true, x, y: 300 }); await wait(30); };
  const scope = () => sent('wa_clear_dropped').filter((i) => i.args.active !== undefined).at(-1)?.args.chatJid;
  const overlay = (p: Mounted) => p.shown('DropOverlay').length;

  test('pasar por encima activa ese panel y mueve el alcance antes de soltar', async () => {
    const { left, right } = await split();
    await hover(500);
    expect(bus.activePanel()).toBe('left');
    expect(scope()).toBe('a');
    expect([overlay(left), overlay(right)]).toEqual([1, 0]);
    await hover(1000);
    expect(bus.activePanel()).toBe('right');
    expect(scope()).toBe('b');
    expect([overlay(left), overlay(right)]).toEqual([0, 1]);
    emit('wa://drag-state', { active: false });
    await wait();
    expect([overlay(left), overlay(right)]).toEqual([0, 0]);
  });

  test('pasar sobre la lista de chats no cambia de panel', async () => {
    await split();
    await hover(100);
    expect(bus.activePanel()).toBe('right');
  });

  test('lo soltado aparece solo en el panel de su chat', async () => {
    const { left, right } = await split();
    await hover(500);
    emit('wa://files-dropped', { files: [attachment('lote-a')], chatJid: 'a', rejected: [], selected: 1 });
    await wait();
    expect(composer(left).droppedFiles).toHaveLength(1);
    expect(composer(right).droppedFiles).toHaveLength(0);
  });

  test('con adjuntos en «a», arrastrar sobre «b» no promete soltarlos allí', async () => {
    const { right } = await split();
    setDroppedFor('a', [attachment('lote-a')]);
    await hover(1000);
    expect(overlay(right)).toBe(0);
    expect(composer(right).droppedFiles).toHaveLength(0);
  });
});
