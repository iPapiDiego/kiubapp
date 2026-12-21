import { describe, expect, test } from 'bun:test';
import { reconcileChatSelection } from '../../src/scripts/chats-selection';
import { resolveStatusSelection } from '../../src/scripts/status-logic';

describe('selección de chats sin acción del usuario', () => {
  test('en modo real no autoselecciona al cargar la lista', () => {
    expect(
      reconcileChatSelection({
        activeJid: null,
        focusedJid: null,
        visibleJids: ['a', 'b'],
        allowAutoSelect: false,
      }),
    ).toEqual({ activeJid: null, focusedJid: null });
  });

  test('en modo real limpia el chat ausente sin elegir otro', () => {
    expect(
      reconcileChatSelection({
        activeJid: 'a',
        focusedJid: 'a',
        visibleJids: ['b', 'c'],
        allowAutoSelect: false,
      }),
    ).toEqual({ activeJid: null, focusedJid: null });
  });

  test('conserva chat abierto y foco si siguen visibles', () => {
    expect(
      reconcileChatSelection({
        activeJid: 'a',
        focusedJid: 'b',
        visibleJids: ['a', 'b'],
        allowAutoSelect: false,
      }),
    ).toEqual({ activeJid: 'a', focusedJid: 'b' });
    expect(
      reconcileChatSelection({
        activeJid: 'a',
        focusedJid: 'b',
        visibleJids: ['a', 'c'],
        allowAutoSelect: false,
      }),
    ).toEqual({ activeJid: 'a', focusedJid: null });
  });

  test('en modo demo mantiene la selección inicial', () => {
    expect(
      reconcileChatSelection({
        activeJid: null,
        focusedJid: null,
        visibleJids: ['a', 'b'],
        allowAutoSelect: true,
      }),
    ).toEqual({ activeJid: 'a', focusedJid: 'a' });
    expect(
      reconcileChatSelection({
        activeJid: 'b',
        focusedJid: 'b',
        visibleJids: ['a'],
        allowAutoSelect: true,
      }),
    ).toEqual({ activeJid: 'a', focusedJid: 'a' });
  });
});

describe('selección de estados sin acción del usuario', () => {
  test('en modo real no elige ni sustituye estados', () => {
    expect(resolveStatusSelection(null, ['a', 'b'], false)).toBeNull();
    expect(resolveStatusSelection('a', ['a', 'b'], false)).toBe('a');
    expect(resolveStatusSelection('x', ['a', 'b'], false)).toBeNull();
    expect(resolveStatusSelection('a', [], false)).toBeNull();
  });

  test('en modo demo elige el primero disponible', () => {
    expect(resolveStatusSelection(null, ['a', 'b'], true)).toBe('a');
    expect(resolveStatusSelection('x', ['a', 'b'], true)).toBe('a');
    expect(resolveStatusSelection(null, [], true)).toBeNull();
  });
});
