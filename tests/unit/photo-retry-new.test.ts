import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import { clearStickerCache, imageAutoDownload, loadPhotoImage } from '../../src/scripts/conversation-media';
import { createPhotoPrivacyGuard, clearPhotoAttempts, photoFailureStatus, photoRetryDelay, recordPhotoAttempt } from '../../src/scripts/conversation-media-retry';

function photo(size = 1024): Message {
  return { id: 'synthetic', chat_jid: 'synthetic', sender_jid: 'synthetic', sender_name: '', from_me: false, timestamp: 0,
    kind: 'image', text: null, caption: null, media: { mime: 'image/jpeg', size, duration_s: 0, file_name: '', has_thumb: false },
    quoted: null, reactions: [], status: null, edited: false, starred: false };
}

describe('reintentos de fotos', () => {
  test('olvida un fallo y permite cargar la misma foto', async () => {
    clearStickerCache();
    let calls = 0;
    const source = async () => { if (++calls === 1) throw new Error('fallo'); return { url: 'asset:synthetic', mime: 'image/jpeg' }; };
    await expect(loadPhotoImage(true, photo(), source)).rejects.toThrow();
    expect(await loadPhotoImage(true, photo(), source)).toBe('asset:synthetic');
    expect(calls).toBe(2);
  });
  test('limita intentos y aumenta la espera', () => {
    clearPhotoAttempts(); const item = photo();
    expect(photoRetryDelay(item, 0)).toBe(0);
    recordPhotoAttempt(item, 0); expect(photoRetryDelay(item, 0)).toBe(1000);
    recordPhotoAttempt(item, 1000); expect(photoRetryDelay(item, 1000)).toBe(2000);
    recordPhotoAttempt(item, 3000); expect(photoRetryDelay(item, 3000)).toBeNull();
  });
  test('descarta resultados anteriores al bloqueo aunque se desbloquee', () => {
    const guard = createPhotoPrivacyGuard();
    const old = guard.token();
    guard.invalidate();
    expect(guard.valid(old)).toBe(false);
    expect(guard.valid(guard.token())).toBe(true);
  });
  test('acepta hasta 5 MiB y distingue los fallos', () => {
    expect(imageAutoDownload(photo(5 * 1024 * 1024))).toBe(true);
    expect(imageAutoDownload(photo(5 * 1024 * 1024 + 1))).toBe(false);
    expect(photoFailureStatus('media_gone', true)).toBe('gone');
    expect(photoFailureStatus('media_phone_unreachable', true)).toBe('failed');
    expect(photoFailureStatus('whatever', false)).toBe('offline');
  });
});
