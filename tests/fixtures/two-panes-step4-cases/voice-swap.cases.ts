/** Paso 4: al intercambiar lados la grabación sigue con su chat; cerrar su panel la cancela. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  bus, composer, msg, reset, sent, split, wait, type Mounted,
} from '../two-panes-ui/panes';

afterEach(reset);
const cancels = () => sent('wa_voice_cancel').length;

describe('3e-4 · voz al intercambiar y cerrar paneles', () => {
  test('swapPanels conserva la grabación con su chat y su cita', async () => {
    const { left, right } = await split();
    left.props('MessageList').onreply(msg('cita-a', 'a'));
    await composer(left).voice.start();
    await wait(30);
    const before = cancels();
    bus.swapPanels();
    await wait(30);
    expect(cancels()).toBe(before);
    expect(bus.panelSelection('left')?.jid).toBe('b');
    expect(bus.panelSelection('right')?.jid).toBe('a');
    expect(composer(left).voice.active).toBe(false);
    expect(composer(right).voice.active).toBe(true);
    await composer(right).voice.send();
    await wait(30);
    expect(sent('wa_voice_send')).toHaveLength(1);
    expect(sent('wa_voice_send')[0]!.args.replyTo).toBe('cita-a');
    const messages = right.props('MessageList').messages as { chat_jid: string }[];
    expect(messages.every((m) => m.chat_jid === 'a')).toBe(true);
  });

  test('el otro panel explica por qué no puede grabar y lo descarta', async () => {
    const { left, right } = await split();
    await composer(left).voice.start();
    await wait(30);
    const starts = sent('wa_voice_start').length;
    await composer(right).voice.start();
    await wait();
    expect(sent('wa_voice_start')).toHaveLength(starts);
    expect(composer(right).voice.errorMessage).toMatch(/otro chat/i);
    expect(composer(right).voice.canDismissError).toBe(true);
    composer(right).voice.dismissError();
    await wait();
    expect(composer(right).voice.errorMessage).toBe('');
    expect(composer(left).voice.active).toBe(true);
  });
});

describe('3e-4 · cerrar el panel que graba', () => {
  test('cerrar el panel derecho mientras graba lo cancela', async () => {
    const { left, right }: { left: Mounted; right: Mounted } = await split();
    const voice = composer(right).voice;
    await voice.start();
    await wait(30);
    expect(voice.active).toBe(true);
    const before = cancels();
    bus.closePanel('right');
    await wait(40);
    expect(cancels()).toBeGreaterThan(before);
    expect(composer(left).voice.active).toBe(false);
    expect(voice.active).toBe(false);
  });
});
