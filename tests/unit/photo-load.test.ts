import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  IMAGE_MAX_BYTES,
  IMAGE_MAX_CONCURRENT,
  STICKER_MAX_RETRIES,
  clearStickerCache,
  clearStickerImage,
  imageAutoDownload,
  loadPhotoImage,
  loadStickerImage,
} from '../../src/scripts/conversation-media';
import { clearPhotoAttempts, photoRetryDelay, recordPhotoAttempt } from '../../src/scripts/conversation-media-retry';

function mediaMessage(id: string, size: number, kind: Message['kind'] = 'image'): Message {
  return {
    id,
    chat_jid: '34600000001@s.whatsapp.net',
    sender_jid: '34600000001@s.whatsapp.net',
    sender_name: 'Contacto',
    from_me: false,
    timestamp: 1,
    kind,
    text: null,
    caption: null,
    media: {
      mime: kind === 'sticker' ? 'image/webp' : 'image/jpeg',
      size,
      duration_s: 0,
      file_name: kind === 'sticker' ? 'sticker.webp' : 'foto.jpg',
      has_thumb: kind !== 'sticker',
    },
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
  };
}

describe('autodescarga de fotos', () => {
  test('solo las fotos de hasta 5 MiB se descargan solas', () => {
    expect(IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(IMAGE_MAX_CONCURRENT).toBe(3);
    expect(imageAutoDownload(mediaMessage('a', 1))).toBe(true);
    expect(imageAutoDownload(mediaMessage('b', IMAGE_MAX_BYTES))).toBe(true);
    expect(imageAutoDownload(mediaMessage('c', IMAGE_MAX_BYTES + 1))).toBe(false);
    expect(imageAutoDownload(mediaMessage('d', 0))).toBe(false);
    expect(imageAutoDownload(mediaMessage('e', 1000, 'sticker'))).toBe(false);
    expect(imageAutoDownload({ ...mediaMessage('f', 1000), media: null })).toBe(false);
  });

  test('no repite una foto ya cargada y limita los intentos fallidos', async () => {
    clearStickerCache();
    let calls = 0;
    const ok = mediaMessage('ok', 1000);
    const loadOk = () => {
      calls += 1;
      return Promise.resolve({ url: 'asset://localhost/%2Fcache%2Ffoto.jpg', mime: 'image/jpeg' });
    };
    expect(await loadPhotoImage(true, ok, loadOk)).toBe('asset://localhost/%2Fcache%2Ffoto.jpg');
    expect(await loadPhotoImage(true, ok, loadOk)).toBe('asset://localhost/%2Fcache%2Ffoto.jpg');
    expect(calls).toBe(1);

    // Un fallo no queda guardado; el tope de intentos automáticos evita bucles.
    let failures = 0;
    const bad = mediaMessage('bad', 1000);
    const loadBad = () => {
      failures += 1;
      return Promise.reject(new Error('offline'));
    };
    clearPhotoAttempts();
    for (let now = 0; photoRetryDelay(bad, now) !== null; now += 10_000) {
      recordPhotoAttempt(bad, now);
      await expect(loadPhotoImage(true, bad, loadBad)).rejects.toThrow('offline');
    }
    expect(failures).toBe(3);
    clearPhotoAttempts();
    clearStickerCache();
  });

  test('mantiene como máximo 3 descargas de fotos simultáneas', async () => {
    clearStickerCache();
    let active = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const loader = () =>
      new Promise<{ url: string; mime: string }>((resolve) => {
        active += 1;
        peak = Math.max(peak, active);
        releases.push(() => {
          active -= 1;
          resolve({ url: 'asset://localhost/x.jpg', mime: 'image/jpeg' });
        });
      });
    const tasks = Array.from({ length: 5 }, (_, index) =>
      loadPhotoImage(true, mediaMessage(`c${index}`, 1000), loader),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(peak).toBe(3);
    let guard = 0;
    while (releases.length > 0 && guard < 20) {
      guard += 1;
      releases.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
    await Promise.all(tasks);
    expect(peak).toBe(3);
    clearStickerCache();
  });

  test('un sticker fallido reintenta con una descarga nueva', async () => {
    const sticker = mediaMessage('s', 1000, 'sticker');
    clearStickerImage(sticker);
    const first = loadStickerImage(false, sticker);
    expect(loadStickerImage(false, sticker)).toBe(first);
    clearStickerImage(sticker);
    const fresh = loadStickerImage(false, sticker);
    expect(fresh).not.toBe(first);
    expect(await fresh).toContain('data:image/svg+xml');
    expect(STICKER_MAX_RETRIES).toBe(2);
  });
});
