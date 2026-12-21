import { describe, expect, test } from 'bun:test';
import { reconcileChatSelection } from '../../src/scripts/chats-selection';

describe('selección de chats archivados', () => {
  test('un archivado abierto sigue existiendo aunque no esté en la lista activa', () => {
    expect(
      reconcileChatSelection({
        activeJid: 'arch-a',
        focusedJid: 'arch-a',
        existingJids: ['a', 'b', 'arch-a'],
        visibleJids: ['a', 'b'],
        allowAutoSelect: false,
      }),
    ).toEqual({ activeJid: 'arch-a', focusedJid: null });
  });

  test('archivar o desarchivar mantiene abierto el chat porque sigue en existentes', () => {
    const before = reconcileChatSelection({
      activeJid: 'c',
      focusedJid: 'c',
      existingJids: ['a', 'c', 'arch-a'],
      visibleJids: ['a', 'c'],
      allowAutoSelect: false,
    });
    expect(before).toEqual({ activeJid: 'c', focusedJid: 'c' });
    const archived = reconcileChatSelection({
      activeJid: 'c',
      focusedJid: 'c',
      existingJids: ['a', 'arch-a', 'c'],
      visibleJids: ['a'],
      allowAutoSelect: false,
    });
    expect(archived).toEqual({ activeJid: 'c', focusedJid: null });
    const restored = reconcileChatSelection({
      activeJid: 'c',
      focusedJid: null,
      existingJids: ['a', 'c', 'arch-a'],
      visibleJids: ['a', 'c'],
      allowAutoSelect: false,
    });
    expect(restored).toEqual({ activeJid: 'c', focusedJid: null });
  });

  test('un chat que desaparece de activos y archivados se cierra', () => {
    expect(
      reconcileChatSelection({
        activeJid: 'arch-a',
        focusedJid: null,
        existingJids: ['a', 'b'],
        visibleJids: ['a', 'b'],
        allowAutoSelect: false,
      }),
    ).toEqual({ activeJid: null, focusedJid: null });
  });

  test('en demo un archivado abierto no se sustituye por el primero visible', () => {
    expect(
      reconcileChatSelection({
        activeJid: 'arch-a',
        focusedJid: null,
        existingJids: ['a', 'b', 'arch-a'],
        visibleJids: ['a', 'b'],
        allowAutoSelect: true,
      }),
    ).toEqual({ activeJid: 'arch-a', focusedJid: null });
  });
});
