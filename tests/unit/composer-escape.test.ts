import { describe, expect, test } from 'bun:test';
import { closeOneLayer } from '../../src/scripts/conversation-escape';

function press(layers: { popup?: boolean; reply?: boolean; tray?: boolean }) {
  const closed: string[] = [];
  let handled = false;
  const used = closeOneLayer(
    { key: 'Escape', defaultPrevented: false, preventDefault: () => { handled = true; } },
    [
      [layers.popup ?? false, () => closed.push('popup')],
      [layers.reply ?? false, () => closed.push('reply')],
      [layers.tray ?? false, () => closed.push('tray')],
    ],
  );
  return { closed, handled, used };
}

describe('Esc cierra una sola cosa', () => {
  test('emojis o menú, luego respuesta, luego bandeja', () => {
    expect(press({ popup: true, reply: true, tray: true })).toEqual({ closed: ['popup'], handled: true, used: true });
    expect(press({ reply: true, tray: true })).toEqual({ closed: ['reply'], handled: true, used: true });
    expect(press({ tray: true })).toEqual({ closed: ['tray'], handled: true, used: true });
  });
  test('sin nada abierto deja el evento para el panel', () => {
    expect(press({})).toEqual({ closed: [], handled: false, used: false });
  });
  test('ignora un Esc ya atendido y otras teclas', () => {
    const open: [boolean, () => void][] = [[true, () => { throw new Error('no debe cerrar'); }]];
    const no = () => {};
    expect(closeOneLayer({ key: 'Escape', defaultPrevented: true, preventDefault: no }, open)).toBe(false);
    expect(closeOneLayer({ key: 'Enter', defaultPrevented: false, preventDefault: no }, open)).toBe(false);
  });
});
