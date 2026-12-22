import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message } from '../../src/types/wa';
import { estimateMessageHeight } from '../../src/scripts/conversation-height';
import { textDirection } from '../../src/scripts/conversation-logic';
import {
  clearMediaMeasures,
  effectiveMediaSize,
  MEDIA_MEASURE_LIMIT,
  mediaBoxForMessage,
  mediaMeasureCacheSize,
  mediaMeasureFor,
  rememberMediaMeasure,
  subscribeMediaMeasures,
  validMediaDimensions,
} from '../../src/scripts/conversation-media-size';
import {
  PhotoThumbQueue,
  isPhotoAutoDownload,
} from '../../src/scripts/media-thumb-queue';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function message(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 1,
    kind: 'image',
    text: null,
    caption: null,
    media: {
      mime: 'image/jpeg',
      size: 1200,
      duration_s: 0,
      file_name: 'foto.jpg',
      has_thumb: true,
    },
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

afterEach(() => {
  clearMediaMeasures();
});

describe('medidas naturales en caché por mensaje', () => {
  test('valida medidas y descarta ceros o valores absurdos', () => {
    expect(validMediaDimensions(800, 600)).toBe(true);
    expect(validMediaDimensions(20000, 20000)).toBe(true);
    expect(validMediaDimensions(0, 600)).toBe(false);
    expect(validMediaDimensions(800, 0)).toBe(false);
    expect(validMediaDimensions(20001, 600)).toBe(false);
    expect(validMediaDimensions(Number.NaN, 600)).toBe(false);
    const m = message('medida-mala');
    expect(rememberMediaMeasure(m, 0, 600)).toBe(false);
    expect(rememberMediaMeasure(m, 800, 30000)).toBe(false);
    expect(mediaMeasureFor(m)).toBeNull();
    expect(mediaMeasureCacheSize()).toBe(0);
  });

  test('actualiza caja y altura estimada cuando la miniatura trae las medidas', () => {
    const m = message('vieja-sin-medidas');
    const fallback = estimateMessageHeight(m, { width: 800, inlineMeta: true });
    expect(mediaBoxForMessage(m, 'image').known).toBe(false);
    let notified = 0;
    const off = subscribeMediaMeasures(() => { notified += 1; });
    try {
      expect(rememberMediaMeasure(m, 600, 900)).toBe(true);
      expect(rememberMediaMeasure(m, 600, 900)).toBe(false);
      expect(notified).toBe(1);
      expect(mediaMeasureFor(m)).toEqual({ width: 600, height: 900 });
      expect(effectiveMediaSize(m)).toEqual({ width: 600, height: 900 });
      expect(mediaBoxForMessage(m, 'image')).toEqual({
        width: 240, height: 360, crop: false, known: true,
      });
      const measured = estimateMessageHeight(m, { width: 800, inlineMeta: true });
      expect(measured).toBe(4 + 24 + 2 + 360 + 4 + 24);
      expect(measured).toBeGreaterThan(fallback);
    } finally {
      off();
    }
    expect(notified).toBe(1);
  });

  test('las medidas guardadas en el mensaje mandan sobre la caché', () => {
    const m = message('con-medidas', {
      media: {
        mime: 'image/jpeg', size: 10, duration_s: 0, file_name: 'a.jpg', has_thumb: true,
        width: 1200, height: 600,
      },
    });
    expect(rememberMediaMeasure(m, 300, 900)).toBe(false);
    expect(effectiveMediaSize(m)).toEqual(m.media);
    expect(mediaBoxForMessage(m, 'image')).toEqual({
      width: 330, height: 165, crop: false, known: true,
    });
  });

  test('la caché es acotada por mensaje y desaloja las medidas más antiguas', () => {
    const messages = Array.from({ length: MEDIA_MEASURE_LIMIT + 2 }, (_, i) =>
      message(`m-${i}`),
    );
    for (const item of messages) expect(rememberMediaMeasure(item, 640, 480)).toBe(true);
    expect(mediaMeasureCacheSize()).toBe(MEDIA_MEASURE_LIMIT);
    expect(mediaMeasureFor(messages[0]!)).toBeNull();
    expect(mediaMeasureFor(messages[1]!)).toBeNull();
    expect(mediaMeasureFor(messages[2]!)).toEqual({ width: 640, height: 480 });
    expect(mediaMeasureFor(messages.at(-1)!)).toEqual({ width: 640, height: 480 });
  });

  test('se limpia a mano y los componentes se suscriben y leen la versión reactiva', () => {
    const m = message('limpiar');
    let notified = 0;
    const off = subscribeMediaMeasures(() => { notified += 1; });
    rememberMediaMeasure(m, 500, 500);
    expect(mediaMeasureFor(m)).toEqual({ width: 500, height: 500 });
    clearMediaMeasures();
    expect(mediaMeasureFor(m)).toBeNull();
    expect(mediaMeasureCacheSize()).toBe(0);
    expect(notified).toBe(2);
    off();
    const cache = read('src/scripts/conversation-media-size.ts');
    expect(cache).toContain("addEventListener('shell-lock-changed'");
    expect(cache).toContain('onAccountChange((change) => {');
    expect(cache).toContain("if (change.type === 'reset') clearMediaMeasures();");
    const reactive = read('src/scripts/conversation-media-size.svelte.ts');
    expect(reactive).toContain('mediaMeasureVersion');
    const image = read('src/components/whatsapp/conversation/ImageMedia.svelte');
    const video = read('src/components/whatsapp/conversation/VideoMedia.svelte');
    const list = read('src/components/whatsapp/conversation/MessageList.svelte');
    for (const source of [image, video]) {
      expect(source).toContain('naturalWidth');
      expect(source).toContain('naturalHeight');
      expect(source).toContain('rememberMediaMeasure');
      expect(source).toContain('mediaMeasureVersion()');
      expect(source).toContain('onload=');
    }
    expect(video).toContain('videoWidth');
    expect(list).toContain('mediaMeasureVersion()');
    expect(list).toContain('resolveAnchoredScrollTop');
    const types = read('src/types/wa.ts');
    expect(types).toContain('width?: number; height?: number');
  });
});

describe('dirección del texto y estructura de la hora', () => {
  test('detecta LTR y RTL por el primer carácter fuerte', () => {
    expect(textDirection('¡Hola!')).toBe('ltr');
    expect(textDirection('Hola 123')).toBe('ltr');
    expect(textDirection('12345')).toBe('ltr');
    expect(textDirection('مرحبا')).toBe('rtl');
    expect(textDirection('שלום')).toBe('rtl');
    expect(textDirection('😀 مرحبا')).toBe('rtl');
    expect(textDirection('😀 Hola')).toBe('ltr');
    expect(textDirection(null)).toBe('ltr');
  });

  test('el texto queda al inicio, la hora al final y el RTL se respeta', () => {
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(bubble).toContain('textDirection(message.text)');
    expect(bubble).toContain('justify-start');
    expect(bubble).not.toContain('justify-end gap-x-gutter-sm');
    expect(bubble).toContain('dir={isText ? direction : undefined}');
    expect(bubble).toContain("{isText ? ' ms-auto' : ''}");
    const quoted = read('src/components/whatsapp/conversation/QuotedPreview.svelte');
    expect(quoted).toContain('border-inline-start');
    expect(quoted).toContain('text-align: start');
  });
});

describe('foto real fallida vuelve a la miniatura sin bucle', () => {
  test('PhotoThumbQueue olvida la URL y permite un único intento nuevo', async () => {
    let calls = 0;
    const queue = new PhotoThumbQueue({
      load: async () => {
        calls += 1;
        if (calls === 1) return { url: 'asset://localhost/borrada.jpg', mime: 'image/jpeg' };
        return null;
      },
    });
    const photo = message('foto-lru');
    expect(isPhotoAutoDownload(photo)).toBe(true);
    expect(await queue.enqueue(photo)).toBe('asset://localhost/borrada.jpg');
    expect(queue.peek(photo)).toBe('asset://localhost/borrada.jpg');
    expect(queue.snapshot().cached).toBe(1);
    queue.forget(photo);
    expect(queue.peek(photo)).toBeNull();
    expect(queue.snapshot().cached).toBe(0);
    const retry = queue.enqueue(photo);
    expect(queue.enqueue(photo)).toBe(retry);
    expect(await retry).toBeNull();
    expect(calls).toBe(2);
    // Tras olvidar la URL quedan tres intentos con espera; después ninguno más.
    for (let i = 0; i < 4; i += 1) expect(await queue.enqueue(photo)).toBeNull();
    expect(calls).toBe(4);
  }, 10_000);

  test('las tarjetas de Galería y Destacados vuelven a la miniatura y olvidan la URL', () => {
    const mediaData = read('src/scripts/media-data.ts');
    expect(mediaData).toContain('export function forgetPhotoThumb');
    expect(mediaData).toContain('photoQueue.forget(message)');
    for (const path of [
      'src/components/whatsapp/gallery/GalleryCard.svelte',
      'src/components/whatsapp/starred/StarredCard.svelte',
    ]) {
      const source = read(path);
      expect(source).toContain('forgetPhotoThumb');
      expect(source).toContain('onerror={handlePreviewError}');
      expect(source).toContain('function handlePreviewError(): void {');
      const handler = source.slice(source.indexOf('function handlePreviewError'));
      const body = handler.slice(0, handler.indexOf('}') + 1);
      expect(body).toContain('if (!photo) return;');
      expect(body).toContain('photo = null;');
      expect(body).toContain('forgetPhotoThumb(message);');
      expect(body).not.toContain('loadPhoto');
      expect(body).not.toContain('requestPhotoThumb');
      expect(body).not.toContain('enqueue');
    }
  });
});
