/** SPLIT_ENABLED=false: voz y arrastre con un solo panel se comportan como hoy. */
import { afterEach, describe, expect, test } from 'bun:test';
import {
  attachment, composer, emit, reset, sent, single, wait,
} from '../two-panes-ui/panes';

afterEach(reset);

describe('3e-4 · un solo panel (SPLIT_ENABLED=false)', () => {
  test('la voz graba, cancela y envía como hoy, sin voiceChatJid', async () => {
    const only = await single('a');
    const voice = composer(only).voice;
    await voice.start();
    await wait(30);
    expect(voice.active).toBe(true);
    expect(sent('wa_voice_start').map((i) => i.args.chatJid)).toEqual(['a']);
    expect(sent('wa_set_active_chat').every((i) => !i.args?.voiceChatJid)).toBe(true);
    const cancels = sent('wa_voice_cancel').length;
    voice.cancel();
    await wait(30);
    expect(voice.active).toBe(false);
    expect(sent('wa_voice_cancel').length).toBe(cancels + 1);
    only.props('MessageList').onreply({ id: 'cita-a', chat_jid: 'a', sender_name: 'Otro', text: 'hola' });
    await voice.start();
    await wait(30);
    await voice.send();
    await wait(30);
    expect(sent('wa_voice_send')).toHaveLength(1);
    expect(sent('wa_voice_send')[0]!.args.replyTo).toBe('cita-a');
    expect(sent('wa_set_active_chat').every((i) => !i.args?.voiceChatJid)).toBe(true);
  });

  test('el arrastre muestra la capa, acepta el archivo y lo suelta como hoy', async () => {
    const only = await single('a');
    emit('wa://drag-state', { active: true, x: 100, y: 300 });
    await wait(30);
    expect(only.shown('DropOverlay')).toHaveLength(1);
    expect(sent('wa_set_drop_target').at(-1)?.args).toEqual({ chatJid: 'a' });
    expect(sent('wa_clear_dropped').at(-1)?.args.chatJid).toBe('a');
    emit('wa://files-dropped', {
      files: [attachment('lote-a')], chatJid: 'a', rejected: [], selected: 1,
    });
    await wait(30);
    expect(composer(only).droppedFiles).toHaveLength(1);
    emit('wa://drag-state', { active: false });
    await wait(30);
    expect(only.shown('DropOverlay')).toHaveLength(0);
  });
});
