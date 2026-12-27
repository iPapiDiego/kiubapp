import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import {
  attachment, audioPlayer, bus, chat, chatActions, composer, emit, emptyConversation, invokes, mediaUi,
  messageSelection, msg, messagesByChat, audios, reset, ROOT, sent, setDroppedFor, setPlatform, single, split, wait,
  type Mounted,
} from '../two-panes-ui/panes';

afterEach(async () => { setPlatform('macos'); await reset(); });

const sendsTo = () => sent('wa_send_text').map((i) => i.args.params.chat_jid);
const list = (panel: Mounted) => panel.props('MessageList');
const press = (key: string, mods: Record<string, boolean>) => {
  window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...mods }));
};

describe('3e-3 · lo de un panel nunca sale desde el otro', () => {
  test('cada panel pinta su chat y envía en él, sea o no el activo', async () => {
    const { left, right } = await split();
    expect([composer(left).chatJid, composer(right).chatJid]).toEqual(['a', 'b']);
    composer(left).onsend('desde a');
    await wait();
    composer(right).onsend('desde b');
    await wait();
    expect(sendsTo()).toEqual(['a', 'b']);
  });

  test('la bandeja de adjuntos de «a» no aparece ni se descarta desde «b»', async () => {
    const { left, right } = await split();
    setDroppedFor('a', [attachment('lote-a')]);
    await wait();
    expect(composer(left).droppedFiles).toHaveLength(1);
    expect(composer(right).droppedFiles).toHaveLength(0);
    composer(right).ondismissdropped();
    expect(mediaUi.dropped).toHaveLength(1);
    expect(sent('wa_enqueue_dropped')).toHaveLength(0);
  });

  test('la cita de «a» no se ve en «b» ni viaja en su envío', async () => {
    const { left, right } = await split();
    list(left).onreply(msg('m-a', 'a'));
    await wait();
    expect(composer(left).reply?.id).toBe('m-a');
    expect(composer(right).reply).toBeNull();
    composer(right).onsend('sin cita');
    await wait();
    expect(sent('wa_send_text').at(-1)!.args.params).toMatchObject({ chat_jid: 'b' });
    expect(sent('wa_send_text').at(-1)!.args.params.reply_to ?? null).toBeNull();
    expect(sent('wa_send_private_reply')).toHaveLength(0);
  });

  test('editar un mensaje de «a» no pone en edición el cuadro de «b»', async () => {
    const { left, right } = await split();
    chatActions.startEdit(msg('mio', 'a', { from_me: true }));
    await wait();
    expect(composer(left).editing?.id).toBe('mio');
    expect(composer(right).editing ?? null).toBeNull();
  });

  test('borrador y barra de deshacer son de cada chat', async () => {
    const { left, right } = await split();
    composer(right).onchange('solo de b');
    await wait();
    expect(composer(right).getDraft()).toBe('solo de b');
    expect(composer(left).getDraft()).toBe('');
    expect([left.props('UndoSendBar').jid, right.props('UndoSendBar').jid]).toEqual(['a', 'b']);
  });

  test('la selección de «a» no convierte el pie de «b» y busca dentro de su panel', async () => {
    const { left, right } = await split();
    messageSelection.start('a');
    await wait();
    const bar = left.props('SelectionBar');
    expect(bar).not.toBeNull();
    expect(right.props('SelectionBar')).toBeNull();
    expect(right.props('Composer')).not.toBeNull();
    expect(bar.getRoot?.()).toBe(left.root);
  });
});

describe('3e-3 · panel activo', () => {
  test('pulsar o tabular en cualquier parte de un panel lo activa antes de recibir teclas', async () => {
    const { left, right } = await split();
    const handler = (panel: Mounted, names: string[]) => {
      const root = panel.nodes[0]!;
      const name = names.find((n) => root.names.includes(n));
      if (!name) throw new Error('La raíz del panel no tiene ' + names.join(' / '));
      return root.get(name) as (event: unknown) => void;
    };
    const event = { target: null, currentTarget: null, preventDefault() {}, stopPropagation() {} };
    handler(left, ['onpointerdowncapture', 'onpointerdown'])(event);
    expect(bus.activePanel()).toBe('left');
    handler(right, ['onfocusin', 'onfocuscapture'])(event);
    expect(bus.activePanel()).toBe('right');
  });

  for (const [platform, mods] of [['macos', { metaKey: true }], ['linux', { ctrlKey: true }]] as const) {
    test(`${platform}: ⌘/Ctrl+F abre la búsqueda solo en el panel activo`, async () => {
      setPlatform(platform);
      const { left, right } = await split();
      press('f', mods);
      await wait();
      expect(left.shown('ConversationSearch')).toHaveLength(0);
      expect(right.shown('ConversationSearch')).toHaveLength(1);
    });
  }

  test('la petición de búsqueda con jid va a su panel y los dos campos tienen id distinto', async () => {
    const { left, right } = await split();
    bus.requestChatSearch('a');
    await wait();
    expect(left.shown('ConversationSearch')).toHaveLength(1);
    expect(right.shown('ConversationSearch')).toHaveLength(0);
    bus.requestChatSearch('b');
    await wait();
    const ids = [left, right].map((p) => p.props('ConversationSearch')?.inputId ?? 'chat-search');
    expect(ids[0]).not.toBe(ids[1]);
  });

  test('cada panel se anuncia con un nombre distinto', async () => {
    const { left, right } = await split();
    const label = (p: Mounted) => p.nodes[0]!.get('aria-label');
    expect(label(left)).not.toBe(label(right));
  });
});

describe('3e-3 · «al final del chat» y leídos por panel', () => {
  const read = (jid: string) => sent('wa_mark_read').filter((i) => i.args.chatJid === jid).length;
  const incoming = async (jid: string, id: string) => { emit('wa://message-upsert', { message: msg(id, jid), live: true }); await wait(30); };

  test('manda el desplazamiento del panel activo, no el del primero del documento', async () => {
    const { left, right } = await split();
    left.root!.log.scrollTop = 0;
    const before = read('b');
    await incoming('b', 'nuevo-1');
    expect(read('b')).toBe(before + 1);
    left.root!.log.scrollTop = 500;
    right.root!.log.scrollTop = 0;
    await incoming('b', 'nuevo-2');
    expect(read('b')).toBe(before + 1);
  });

  test('el panel no activo no marca como leído aunque esté al final', async () => {
    await split();
    const before = read('a');
    await incoming('a', 'nuevo-a');
    expect(read('a')).toBe(before);
  });
});

describe('3e-3 · un solo visor y sin tapar el otro panel', () => {
  const all = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? all(`${dir}/${e.name}`) : /\.(svelte|astro)$/.test(e.name) ? [`${dir}/${e.name}`] : []);

  test('con el visor abierto se pinta como mucho uno entre los dos paneles', async () => {
    const { left, right } = await split();
    mediaUi.viewer = { url: 'blob:x', mime: 'image/png', alt: 'foto' };
    await wait();
    expect(left.shown('MediaViewer').length + right.shown('MediaViewer').length).toBeLessThanOrEqual(1);
    expect(all(ROOT + 'src').some((f) => readFileSync(f, 'utf8').includes('<MediaViewer'))).toBe(true);
  });

  test('un panel derecho vacío no hace aparecer «sin conversación» encima del izquierdo', async () => {
    const { left } = await split();
    bus.selectConversation(null);
    await wait(30);
    expect(left.props('Composer')?.chatJid).toBe('a');
    expect(emptyConversation.hidden).toBe(true);
  });
});

describe('3e-3 · audio', () => {
  const voz = (id: string, jid: string) => msg(id, jid, { kind: 'audio', media: { duration_s: 10, voice: true, waveform: [1] } });

  test('cambiar de chat en un panel no para el audio del otro', async () => {
    await split();
    const note = voz('v1', 'a');
    audioPlayer.toggle(note);
    await wait(30);
    expect(audioPlayer.snapshot(note).playing).toBe(true);
    bus.selectConversation(chat('c'));
    await wait(30);
    expect(audioPlayer.snapshot(note).playing).toBe(true);
  });

  test('cambiar de chat en el panel que suena sí lo para', async () => {
    await split();
    const note = voz('v1', 'a');
    audioPlayer.toggle(note);
    await wait(30);
    bus.activatePanel('left');
    bus.selectConversation(chat('c'));
    await wait(30);
    expect(audioPlayer.snapshot(note).playing).toBe(false);
  });
});

describe('3e-3 · notas de voz seguidas', () => {
  test('al terminar una nota de «a» suena la siguiente de «a» aunque «b» se haya montado después', async () => {
    const notes = ['v1', 'v2'].map((id) => msg(id, 'a', { kind: 'voice', media: { duration_s: 5, voice: true, waveform: [1] } }));
    messagesByChat.set('a', notes);
    await split();
    audios.length = 0;
    audioPlayer.toggle(notes[0]);
    await wait(30);
    audios.at(-1)!.onended();
    await wait(30);
    expect(audioPlayer.snapshot(notes[1]).playing).toBe(true);
  });
});

describe('3e-3 · cerrar un panel', () => {
  const closeButton = (p: Mounted) => p.shown('button').find((n) => n.names.includes('aria-label')
    && /^Cerrar (este )?panel/i.test(String(n.get('aria-label'))));

  test('«Cerrar panel» cierra el suyo y conserva cita y borrador del otro', async () => {
    const { left, right } = await split();
    list(right).onreply(msg('m-b', 'b'));
    composer(right).onchange('a medias');
    await wait();
    const button = closeButton(left);
    expect(button).toBeDefined();
    expect(closeButton(right)).toBeDefined();
    button!.get('onclick')({ preventDefault() {}, stopPropagation() {} });
    await wait(40);
    expect(bus.panelSelection('left')?.jid).toBe('b');
    expect(bus.panelSelection('right')).toBeNull();
    expect(composer(left).getDraft()).toBe('a medias');
    expect(composer(left).reply?.id).toBe('m-b');
  });
});

describe('3e-3 · con un solo panel nada cambia', () => {
  test('envía, busca, pinta un visor y no ofrece cerrar panel', async () => {
    const only = await single('a');
    composer(only).onsend('hola');
    press('f', { metaKey: true });
    await wait();
    expect(sendsTo()).toEqual(['a']);
    expect(only.shown('ConversationSearch')).toHaveLength(1);
    expect(bus.activePanel()).toBe('left');
    expect(only.shown('button').filter((n) => n.names.includes('aria-label') && /cerrar (este )?panel/i.test(String(n.get('aria-label'))))).toHaveLength(0);
    expect(invokes.some((i) => i.args?.voiceChatJid)).toBe(false);
  });
});
