import { afterEach, describe, expect, test } from 'bun:test';
import { attachment, bus, chat, element, mount, reset, sent, setDroppedFor, wait, type Mounted } from '../two-panes-ui/panes';
import { invokes } from '../two-panes-ui/mount';

const stops: Mounted[] = [];
afterEach(async () => { stops.splice(0).forEach((m) => m.stop()); await reset(); });

async function composer(chatJid: string, extra: Record<string, unknown> = {}) {
  const area = element({ editable: true });
  const voice = { active: false, errorMessage: '', canDismissError: false, dismissError() {}, start() {} };
  const panel = await mount('src/components/whatsapp/conversation/Composer.svelte', {
    chatJid, voice, initialDraft: '', reply: null, editing: null, droppedFiles: [], getDraft: () => '',
    onchange() {}, onsend() {}, onsendmedia: async () => true, ontyping() {}, oncancelreply() {}, ...extra,
  }, { binds: { textarea: area } });
  stops.push(panel);
  return { panel, area };
}
/** Izquierdo «a», derecho «b» activo. */
function twoChats(a = chat('a'), b = chat('b')): void { bus.selectConversation(a); bus.openBeside(b); }
const textarea = (panel: Mounted) => panel.find('textarea')[0]!;

describe('3e-3 · el foco del cuadro sigue al panel activo', () => {
  test('al abrir solo toma el foco el cuadro del panel activo', async () => {
    twoChats();
    const left = await composer('a');
    const right = await composer('b');
    await wait(60);
    expect(left.area.focusCalls).toBe(0);
    expect(right.area.focusCalls).toBeGreaterThan(0);
  });

  test('al cambiar de panel el foco sale del otro cuadro y no se queda escribiendo allí', async () => {
    twoChats();
    const left = await composer('a');
    const right = await composer('b');
    await wait(60);
    bus.activatePanel('left');
    await wait(60);
    expect(document.activeElement).toBe(left.area as unknown as Element);
    bus.activatePanel('right');
    await wait(60);
    expect(document.activeElement).toBe(right.area as unknown as Element);
  });
});

describe('3e-3 · el cuadro de «a» usa «a» aunque el activo sea «b»', () => {
  const image = { clipboardData: { types: ['Files'], getData: () => '' }, preventDefault() {} };

  test('pegar una imagen va a la bandeja de su chat', async () => {
    twoChats();
    const { panel } = await composer('a');
    textarea(panel).get('onpaste')(image);
    await wait();
    expect(sent('wa_paste_attachment').map((i) => i.args.chatJid)).toEqual(['a']);
  });

  test('con adjuntos en el otro panel, pegar avisa y no los mezcla', async () => {
    twoChats();
    setDroppedFor('a', [attachment('lote-a')]);
    const { panel } = await composer('b');
    textarea(panel).get('onpaste')(image);
    await wait();
    expect(sent('wa_paste_attachment')).toHaveLength(0);
    expect(panel.props('ComposerAlerts').pasteError).toMatch(/adjuntos del otro chat/i);
  });

  test('vista previa del enlace y stickers reciben el chat de su cuadro', async () => {
    twoChats();
    const { panel } = await composer('a');
    expect(panel.props('LinkPreviewComposer').chatJid).toBe('a');
    const sticker = panel.find('button').find((n) => n.names.includes('aria-label') && n.get('aria-label') === 'Stickers')!;
    sticker.get('onclick')({});
    await wait();
    expect(panel.props('ComposerLayers').chatJid).toBe('a');
  });

  test('las menciones se piden para el grupo de su cuadro, no para el activo', async () => {
    const group = (jid: string) => ({ jid, name: jid, kind: 'group' as const });
    twoChats(group('1@g.us'), group('2@g.us'));
    const { panel, area: target } = await composer('1@g.us');
    invokes.length = 0;
    Object.assign(target, { value: '@', selectionStart: 1, selectionEnd: 1 });
    textarea(panel).get('oninput')({ currentTarget: target, target, isComposing: false });
    await wait(60);
    const asked = JSON.stringify(invokes.filter((i) => i.cmd !== 'wa_set_typing'));
    expect(asked).not.toContain('2@g.us');
    expect(asked).toContain('1@g.us');
  });

  test('un borrador restaurado de «b» no entra en el cuadro de «a»', async () => {
    twoChats();
    const { panel } = await composer('a', { getDraft: () => 'texto de b' });
    window.dispatchEvent(new CustomEvent('wa-draft-restored', { detail: { jid: 'b' } }));
    await wait();
    expect(panel.shown('button').some((n) => n.names.includes('type') && n.get('type') === 'submit')).toBe(false);
  });
});
