import { describe, expect, test } from 'bun:test';
import type { Chat, ChatKind, Message } from '../../src/types/wa';
import { messageMenuActions } from '../../src/scripts/message-menu';
import {
  chatMenuItems,
  runChatAction,
  splitArchived,
} from '../../src/scripts/chat-actions';
import { isTextField, placeSubmenu, pointInRects } from '../../src/scripts/context-menu';

const chat = (over: Partial<Chat> = {}): Chat => ({
  jid: 'demo@s.whatsapp.net', name: 'Demo', kind: 'direct', last: null, unread: 0,
  pinned: false, archived: false, muted: false, favorite: false, ...over,
});

const menu = (over: Partial<Chat> = {}, online = true) =>
  chatMenuItems(chat(over), { online, onopen() {}, oninfo() {}, onaction() {} });
const ids = (over: Partial<Chat> = {}) => menu(over).map((item) => item.id);

describe('menú de chat', () => {
  test('ofrece las acciones según el estado del chat', () => {
    expect(ids()).toEqual(['open', 'mark_unread', 'pin', 'mute', 'archive', 'info']);
    expect(ids({ unread: 2, pinned: true, muted: true, archived: true }))
      .toEqual(['open', 'mark_read', 'unpin', 'unmute', 'unarchive', 'info']);
    expect(menu().find((item) => item.id === 'mute')?.children?.map((item) => item.label))
      .toEqual(['8 horas', '1 semana', 'Siempre']);
  });

  test('canales y difusión solo muestran acciones válidas', () => {
    expect(ids({ kind: 'channel' as ChatKind })).toEqual(['open', 'info']);
    expect(ids({ kind: 'broadcast' as ChatKind })).toEqual(['open', 'info']);
  });

  test('sin conexión deshabilita los cambios pero no abrir ni ver información', () => {
    const enabled = menu({}, false).filter((item) => !item.disabled).map((item) => item.id);
    expect(enabled).toEqual(['open', 'info']);
  });
});

describe('Ver foto y Ver', () => {
  test('Ver foto va arriba solo si se pulsó sobre una foto', () => {
    const handlers = { online: true, onopen() {}, oninfo() {}, onaction() {} };
    expect(chatMenuItems(chat(), { ...handlers, onphoto() {} })[0]?.label).toBe('Ver foto');
    expect(ids()).not.toContain('photo');
  });

  test('Ver es la primera opción en fotos y videos, también en solo lectura', () => {
    const media = (kind: 'image' | 'video' | 'document') => ({
      id: 'm', chat_jid: 'demo@s.whatsapp.net', kind, status: null, text: null, caption: null,
      starred: false, media: { mime: 'x', size: 1, duration_s: 0, file_name: '', has_thumb: false },
    }) as unknown as Message;
    for (const kind of ['image', 'video'] as const) {
      expect(messageMenuActions(media(kind), { readOnly: false })[0]?.label).toBe('Ver');
      expect(messageMenuActions(media(kind), { readOnly: true })[0]?.id).toBe('view');
    }
    expect(messageMenuActions(media('document'), { readOnly: false }).map((a) => a.id))
      .not.toContain('view');
  });
});

describe('cambio optimista', () => {
  test('se ve al momento, envía la duración y vuelve atrás si falla', async () => {
    const target = chat();
    const sent: unknown[] = [];
    const ok = await runChatAction({
      jid: target.jid, action: 'mute', durationS: 28800, find: () => target,
      send: async (...args) => {
        sent.push(...args, target.muted);
        throw new Error('sin red');
      },
    });
    expect(ok).toBe(false);
    expect(sent).toEqual([target.jid, 'mute', 28800, true]);
    expect(target.muted).toBe(false);
  });

  test('no pisa una versión nueva del chat al fallar', async () => {
    const before = chat();
    let current = before;
    await runChatAction({
      jid: before.jid, action: 'pin', durationS: null, find: () => current,
      send: async () => {
        current = chat({ pinned: true });
        throw new Error('sin red');
      },
    });
    expect(current.pinned).toBe(true);
  });

  test('en demo cambia el estado local y archivar mueve de lista', async () => {
    const target = chat({ pinned: true });
    await runChatAction({
      jid: target.jid, action: 'archive', durationS: null, find: () => target, send: null,
    });
    const lists = splitArchived([target], []);
    expect(lists.active).toEqual([]);
    expect(lists.archived).toEqual([target]);
    expect(target.pinned).toBe(false);
  });
});

describe('menú nativo y colocación', () => {
  test('solo los campos de texto conservan el menú nativo', () => {
    expect(isTextField({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTextField({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextField({ isContentEditable: true })).toBe(true);
    expect(isTextField({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTextField({ tagName: 'DIV' })).toBe(false);
  });

  test('detecta el puntero sobre la selección y gira el submenú en el borde', () => {
    const rects = [{ left: 0, top: 0, right: 10, bottom: 10 }];
    expect(pointInRects(5, 5, rects)).toBe(true);
    expect(pointInRects(20, 5, rects)).toBe(false);
    const bounds = { left: 0, top: 0, right: 500, bottom: 500 };
    const size = { width: 200, height: 100 };
    expect(placeSubmenu({ left: 10, top: 50, right: 200, bottom: 80 }, size, bounds).left).toBe(204);
    expect(placeSubmenu({ left: 280, top: 50, right: 470, bottom: 80 }, size, bounds).left).toBe(76);
  });
});
