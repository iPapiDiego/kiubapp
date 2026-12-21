import { describe, expect, test } from 'bun:test';
import {
  STICKER_MAX_BYTES,
  STICKER_MAX_CONCURRENT,
  createTaskLimiter,
  stickerAutoDownload,
} from '../../src/scripts/conversation-media';
import type { Message } from '../../src/types/wa';

const sticker = (size: number, kind: Message['kind'] = 'sticker'): Message => ({
  id: 's1',
  chat_jid: '1@s.whatsapp.net',
  sender_jid: '1@s.whatsapp.net',
  sender_name: 'Contacto',
  from_me: false,
  timestamp: 1,
  kind,
  text: null,
  caption: null,
  media: { mime: 'image/webp', size, duration_s: 0, file_name: 'a.webp', has_thumb: false },
  quoted: null,
  reactions: [],
  status: null,
  edited: false,
  starred: false,
});

describe('carga de stickers', () => {
  test('solo los stickers de menos de 1 MB se descargan solos', () => {
    expect(stickerAutoDownload(sticker(1000))).toBe(true);
    expect(stickerAutoDownload(sticker(STICKER_MAX_BYTES - 1))).toBe(true);
    expect(stickerAutoDownload(sticker(STICKER_MAX_BYTES))).toBe(false);
    expect(stickerAutoDownload(sticker(1000, 'image'))).toBe(false);
    expect(stickerAutoDownload({ ...sticker(1000), media: null })).toBe(false);
  });

  test('el limitador mantiene como máximo 3 tareas simultáneas', async () => {
    const limiter = createTaskLimiter(STICKER_MAX_CONCURRENT);
    let active = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const tasks = Array.from({ length: 7 }, () =>
      limiter.run(
        () => new Promise<void>((resolve) => {
          active += 1;
          peak = Math.max(peak, active);
          releases.push(() => {
            active -= 1;
            resolve();
          });
        }),
      ),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(peak).toBe(3);
    let guard = 0;
    while (releases.length > 0 && guard < 50) {
      guard += 1;
      releases.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
    await Promise.all(tasks);
    expect(peak).toBe(3);
  });
});
