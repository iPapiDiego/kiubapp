import { describe, expect, test } from 'bun:test';
import { infoSubtitle, remainingMedia } from '../../src/components/whatsapp/info/chat-info-logic';
import { createChatMediaViewer, type ChatMediaViewerState } from '../../src/scripts/chat-media-viewer';
import type { ChatInfo, Message } from '../../src/types/wa';

const info: ChatInfo = {
  jid: 'demo', name: 'Demo', kind: 'direct', phone_formatted: null, about: null,
  member_count: null, media_count: 0, starred_count: 0,
};
const message = (id: string): Message => ({ id, chat_jid: 'demo', kind: 'image', caption: null } as Message);

function setup() {
  let shown: string | null = null;
  const saved: string[] = [];
  const viewer = createChatMediaViewer({
    list: async (_jid, before) => before === null
      ? { items: [{ message: message('c') }, { message: message('b') }], next_before: '2' }
      : { items: [{ message: message('a') }], next_before: null },
    source: async (m) => ({ url: m.id, mime: 'image/png' }),
    avatar: async () => 'avatar',
    show: async (source) => { shown = source.url; },
    shownUrl: async () => shown,
    save: async (m) => { saved.push(m.id); return true; },
    canSave: true,
  });
  let state!: ChatMediaViewerState;
  viewer.subscribe((value) => { state = value; });
  return { viewer, saved, state: () => state, shown: () => shown, close: () => { shown = null; } };
}

describe('panel de información', () => {
  test('no inventa datos ausentes', () => {
    expect(infoSubtitle(info)).toBeNull();
    expect(infoSubtitle({ ...info, kind: 'group' })).toBeNull();
    expect(infoSubtitle({ ...info, kind: 'group', member_count: 4 })).toBe('4 miembros');
    expect(remainingMedia(18, 3)).toBe(15);
    expect(remainingMedia(2, 2)).toBe(0);
  });

  test('navega hacia atrás entre páginas y guarda el archivo visible', async () => {
    const t = setup();
    await t.viewer.openMedia('demo', 'c');
    expect(t.state()).toMatchObject({ url: 'c', hasPrev: true, hasNext: false });
    await t.viewer.step(-1);
    await t.viewer.step(-1);
    expect(t.state()).toMatchObject({ url: 'a', hasPrev: false, hasNext: true });
    await t.viewer.save();
    await t.viewer.step(1);
    expect(t.shown()).toBe('b');
    expect(t.saved).toEqual(['a']);
  });

  test('no reabre un visor ya cerrado y la foto de perfil no tiene flechas', async () => {
    const t = setup();
    await t.viewer.openMedia('demo', 'c');
    t.close();
    await t.viewer.step(-1);
    expect(t.shown()).toBeNull();
    await t.viewer.openPhoto('demo', 'Demo');
    expect(t.shown()).toBe('avatar');
    expect(t.state()).toMatchObject({ url: null, canSave: false });
  });
});
