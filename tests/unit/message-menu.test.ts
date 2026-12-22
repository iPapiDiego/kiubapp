import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { groupMessageMenuActions, messageActionBar, messageMenuActions } from '../../src/scripts/message-menu';
import { nextMenuIndex } from '../../src/scripts/menu-navigation';

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1', chat_jid: 'c1@s.whatsapp.net', sender_jid: 'c1@s.whatsapp.net',
    sender_name: 'Ana', from_me: true, timestamp: 1, kind: 'text', text: 'hola',
    caption: null, media: null, quoted: null, reactions: [], status: 'sent',
    edited: false, starred: false, ...overrides,
  };
}

describe('menú tipado del mensaje', () => {
  test('agrupa respondidas, organización y guardado sin grupos vacíos', () => {
    const actions = messageMenuActions(message(), { readOnly: false });
    expect(actions.map((action) => action.id)).toEqual(['reply', 'react', 'star', 'copy']);
    const groups = groupMessageMenuActions(actions);
    expect(groups.map((group) => group.group)).toEqual(['reply', 'organize']);
    expect(groups[0]?.actions.map((action) => action.id)).toEqual(['reply', 'react']);
    expect(groups[1]?.actions.map((action) => action.id)).toEqual(['star', 'copy']);
  });

  test('solo lectura oculta responder, reaccionar y destacar; conserva copiar y guardar', () => {
    const media = message({ kind: 'image', caption: 'foto', media: { mime: 'image/jpeg', size: 1, duration_s: 0, file_name: 'a.jpg', has_thumb: true } });
    const actions = messageMenuActions(media, { readOnly: true });
    expect(actions.map((action) => action.id)).toEqual(['view', 'copy', 'save']);
    expect(groupMessageMenuActions(actions).map((group) => group.group)).toEqual(['reply', 'organize', 'save']);
  });

  test('eliminados no tienen acciones y fallidos solo copiar texto', () => {
    expect(messageMenuActions(message({ kind: 'deleted', text: null, status: null }), { readOnly: false }))
      .toEqual([]);
    const failed = messageMenuActions(message({ status: 'failed' }), { readOnly: false });
    expect(failed.map((action) => action.id)).toEqual(['copy']);
  });

  test('destacado cambia etiqueta e icono', () => {
    const [star] = messageMenuActions(message({ starred: true }), { readOnly: false })
      .filter((action) => action.id === 'star');
    expect(star?.label).toBe('Quitar de destacados');
    expect(star?.icon).toBe('star_fill');
  });

  test('barra de acciones: solo lectura deja «…»; eliminados no ofrecen responder ni reaccionar', () => {
    expect(messageActionBar(message(), { readOnly: true })).toEqual({ reply: false, react: false, menu: true });
    expect(messageActionBar(message(), { readOnly: false })).toEqual({ reply: true, react: true, menu: true });
    expect(messageActionBar(message({ kind: 'deleted', text: null, status: null }), { readOnly: false }))
      .toEqual({ reply: false, react: false, menu: false });
    expect(messageActionBar(message({ status: 'pending', text: null }), { readOnly: false }))
      .toEqual({ reply: false, react: false, menu: false });
    expect(messageActionBar(message({ status: 'failed' }), { readOnly: false }))
      .toEqual({ reply: false, react: false, menu: true });
  });

  test('teclado del menú: flechas con vuelta e Inicio/Fin', () => {
    expect(nextMenuIndex('ArrowDown', 2, 4)).toBe(3);
    expect(nextMenuIndex('ArrowDown', 3, 4)).toBe(0);
    expect(nextMenuIndex('ArrowUp', 0, 4)).toBe(3);
    expect(nextMenuIndex('ArrowUp', -1, 4)).toBe(3);
    expect(nextMenuIndex('Home', 2, 4)).toBe(0);
    expect(nextMenuIndex('End', 0, 4)).toBe(3);
    expect(nextMenuIndex('Escape', 1, 4)).toBeNull();
    expect(nextMenuIndex('ArrowDown', 0, 0)).toBeNull();
  });
});
