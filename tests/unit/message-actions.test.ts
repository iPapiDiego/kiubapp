import { describe, expect, test } from 'bun:test';
import {
  applyDeletion, canDeleteForEveryone, canEdit, canShowInfo, EDIT_WINDOW_S, editableText, REVOKE_WINDOW_S,
} from '../../src/scripts/action-rules';
import { maxTargets, toggleTarget } from '../../src/scripts/forward-logic';
import { infoSections } from '../../src/scripts/message-info';
import { extendedMenuGroups } from '../../src/scripts/message-menu-extra';
import type { MessageInfo } from '../../src/types/message-actions';
import type { Chat, Message } from '../../src/types/wa';

const NOW = 1_000_000;
const GROUP = '120363000000000001@g.us';
const message = (extra: Partial<Message> = {}): Message => ({
  id: 'm', chat_jid: GROUP, sender_jid: '34600000001@s.whatsapp.net', sender_name: 'Ana', from_me: true,
  timestamp: NOW - 60, kind: 'text', text: 'hola', caption: null, media: null, quoted: null,
  reactions: [], status: 'sent', edited: false, starred: false, ...extra,
});
const menu = (value: Message, chat = { canPin: true, pinnedId: null as string | null, now: NOW }) =>
  extendedMenuGroups(value, { readOnly: false, platform: 'macos', chat })
    .flatMap((entry) => entry.actions.map((action) => action.id));

describe('plazos', () => {
  test('editar: solo lo propio, enviado y dentro de 15 minutos', () => {
    expect(EDIT_WINDOW_S).toBe(900);
    expect(canEdit(message(), NOW)).toBe(true);
    expect(canEdit(message({ timestamp: NOW - EDIT_WINDOW_S }), NOW)).toBe(false);
    expect(canEdit(message({ from_me: false }), NOW)).toBe(false);
    expect(canEdit(message({ status: 'failed' }), NOW)).toBe(false);
    expect(canEdit(message({ kind: 'voice' }), NOW)).toBe(false);
    expect(editableText(message({ kind: 'image', text: null, caption: 'pie' }))).toBe('pie');
    expect(menu(message())).toContain('edit');
    expect(menu(message({ timestamp: NOW - 3600 }))).not.toContain('edit');
  });

  test('para todos: propio en plazo, o ajeno en un grupo que administro', () => {
    const theirs = message({ from_me: false, status: null });
    expect(canDeleteForEveryone(message(), false, NOW)).toBe(true);
    expect(canDeleteForEveryone(theirs, false, NOW)).toBe(false);
    expect(canDeleteForEveryone(theirs, true, NOW)).toBe(true);
    expect(canDeleteForEveryone({ ...theirs, chat_jid: '1@s.whatsapp.net' }, true, NOW)).toBe(false);
    expect(canDeleteForEveryone(message({ timestamp: NOW - REVOKE_WINDOW_S }), false, NOW)).toBe(false);
  });
});

describe('menú', () => {
  test('fijar o quitar según el fijado y el permiso; información solo de lo mío', () => {
    expect(menu(message())).toContain('pin');
    expect(menu(message(), { canPin: true, pinnedId: 'm', now: NOW })).toContain('unpin');
    expect(menu(message(), { canPin: false, pinnedId: null, now: NOW })).not.toContain('pin');
    expect(menu(message()).at(-1)).toBe('delete');
    expect(canShowInfo(message({ from_me: false }))).toBe(false);
    expect(menu(message({ kind: 'deleted', text: null }))).toEqual(['delete']);
  });
});

describe('borrado e información', () => {
  test('para mí quita la fila; para todos la deja marcada', () => {
    expect(applyDeletion([message()], 'm', true)).toEqual([]);
    expect(applyDeletion([message()], 'm', false)[0]?.kind).toBe('deleted');
  });

  test('sin confirmaciones no hay sección de lectura', () => {
    const info: MessageInfo = { sent_at: 1, status: 'read', group: false, voice: true, read_hidden: true,
      complete: true, entries: [{ jid: 'a', name: 'Ana', delivered_at: 2, read_at: 0, played_at: 3 }] };
    expect(infoSections(info).map((s) => s.title)).toEqual(['Reproducido', 'Entregado']);
    expect(infoSections({ ...info, read_hidden: false }).map((s) => s.title)).toEqual(['Reproducido', 'Leído', 'Entregado']);
  });
});

test('fijar ofrece 24 h y 7 días; eliminar para mí se declara solo local', async () => {
  const read = (name: string) => Bun.file(`src/components/whatsapp/conversation/${name}.svelte`).text();
  const pin = await read('PinDialog');
  expect(pin).toContain('value: 604800');
  expect(pin).not.toContain('2592000');
  expect(await read('DeleteDialog')).toContain('se elimina en este equipo; en tu teléfono seguirá');
});

test('lo reenviado muchas veces admite un solo destino', () => {
  expect(maxTargets([message({ forwarded: 4 })])).toBe(5);
  expect(maxTargets([message(), message({ forwarded: 5 })])).toBe(1);
  const chat = (jid: string) => ({ jid }) as Chat;
  expect(toggleTarget([chat('a')], chat('b'), 1)).toHaveLength(1);
});
