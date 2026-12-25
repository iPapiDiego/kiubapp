import { describe, expect, test } from 'bun:test';
import { composerMayTakeFocus, opensChat, placeCaretAtEnd } from '../../src/scripts/conversation-focus';

const free = {
  locked: false, voiceActive: false, layerOpen: false, searchOpen: false, visible: true, typingElsewhere: false,
};

describe('foco al abrir un chat', () => {
  test('toma el foco cuando nada lo impide', () => {
    expect(composerMayTakeFocus(free)).toBe(true);
  });

  test.each([
    ['locked'], ['voiceActive'], ['layerOpen'], ['searchOpen'], ['typingElsewhere'],
  ])('no roba el foco con %s', (key) => {
    expect(composerMayTakeFocus({ ...free, [key]: true })).toBe(false);
  });

  test('no enfoca un cuadro oculto', () => {
    expect(composerMayTakeFocus({ ...free, visible: false })).toBe(false);
  });

  test('deja el cursor al final del borrador sin desplazar la página', () => {
    const calls: unknown[] = [];
    const area = {
      value: 'hola\nmundo', scrollTop: 0, scrollHeight: 40,
      focus: (options: unknown) => calls.push(options),
      setSelectionRange: (from: number, to: number) => calls.push([from, to]),
    };
    placeCaretAtEnd(area);
    expect(calls).toEqual([{ preventScroll: true }, [10, 10]]);
    expect(area.scrollTop).toBe(40);
  });

  const target = (matches: string[]) => ({
    closest: (selector: string) => (matches.includes(selector) ? {} : null),
  });
  const row = target(['[id^="chat-option-"]']);
  const list = target(['[role="listbox"][aria-activedescendant]']);

  test('clic en una fila y Enter en la lista abren un chat', () => {
    expect(opensChat({ type: 'click', target: row })).toBe(true);
    expect(opensChat({ type: 'keydown', key: 'Enter', target: list })).toBe(true);
  });

  test('recorrer con flechas o pulsar en otro sitio no abre nada', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      expect(opensChat({ type: 'keydown', key, target: list })).toBe(false);
    }
    expect(opensChat({ type: 'click', target: list })).toBe(false);
    expect(opensChat({ type: 'keydown', key: 'Enter', target: target([]) })).toBe(false);
    expect(opensChat({ type: 'click', target: null })).toBe(false);
  });
});
