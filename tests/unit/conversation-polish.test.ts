import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message } from '../../src/types/wa';
import { conversationHeaderActions, callsAllowed } from '../../src/scripts/conversation-header';
import { estimateMessageHeight } from '../../src/scripts/conversation-logic';
import {
  consumePendingGalleryChat,
  openChatMedia,
  onGalleryChatTarget,
} from '../../src/scripts/conversation-media-link';
import {
  fittedMediaHeight,
  mediaBox,
  MEDIA_MAX_HEIGHT,
  MEDIA_MAX_WIDTH,
  MEDIA_MIN_HEIGHT,
  MEDIA_MIN_WIDTH,
} from '../../src/scripts/conversation-media-box';
import { quotedBubbleContent, QUOTED_UNAVAILABLE_TEXT } from '../../src/scripts/quoted-logic';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function msg(id: string, overrides: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 1,
    kind: 'text',
    text: id,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

function photo(id: string, width?: number, height?: number, overrides: Partial<Message> = {}): Message {
  return msg(id, {
    kind: 'image',
    text: null,
    media: {
      mime: 'image/jpeg',
      size: 100,
      duration_s: 0,
      file_name: 'foto.jpg',
      has_thumb: true,
      width,
      height,
    },
    ...overrides,
  });
}

const quoted = (extra: Record<string, unknown>) =>
  ({ id: 'q', sender_name: 'Sofía', preview: '', ...extra }) as NonNullable<Message['quoted']>;

describe('citas dentro de la burbuja', () => {
  test('cada tipo multimedia muestra icono y etiqueta sin el emoji antiguo', () => {
    const cases = [
      ['image', '📷 Foto', 'photo', 'Foto'],
      ['video', '📹 Vídeo', 'movie', 'Vídeo'],
      ['voice', '🎤 Audio', 'mic', 'Nota de voz'],
      ['audio', '🎤 Audio', 'music_note', 'Audio'],
      ['document', '📄 Documento', 'description', 'Documento'],
      ['sticker', 'Sticker', 'mood', 'Sticker'],
    ] as const;
    for (const [kind, preview, icon, label] of cases) {
      const result = quotedBubbleContent(quoted({ kind, preview }));
      expect(result.type).toEqual({ icon, label });
      expect(result.text).toBe('');
      expect(result.unavailable).toBe(false);
    }
  });

  test('miniatura solo con has_thumb y nunca con el original no disponible', () => {
    expect(quotedBubbleContent(quoted({ kind: 'image', has_thumb: true, preview: '📷 Foto' })).thumbnail).toBe(true);
    expect(quotedBubbleContent(quoted({ kind: 'image', has_thumb: false, preview: '📷 Foto' })).thumbnail).toBe(false);
    const missing = quotedBubbleContent(quoted({ available: false, kind: 'image', has_thumb: true, preview: 'Foto' }));
    expect(missing).toEqual({
      type: null,
      text: QUOTED_UNAVAILABLE_TEXT,
      thumbnail: false,
      unavailable: true,
    });
  });

  test('datos antiguos sin kind: etiqueta con emoji pasa a icono y texto, y el resto se conserva', () => {
    expect(quotedBubbleContent(quoted({ preview: '📷 Foto' }))).toEqual({
      type: { icon: 'photo', label: 'Foto' },
      text: '',
      thumbnail: false,
      unavailable: false,
    });
    expect(quotedBubbleContent(quoted({ preview: '¿Llegaste bien?' })).text).toBe('¿Llegaste bien?');
    expect(quotedBubbleContent(quoted({ preview: 'Mira 📷 la cala' })).text).toBe('Mira 📷 la cala');
    expect(quotedBubbleContent(quoted({ preview: '' }))).toMatchObject({
      text: QUOTED_UNAVAILABLE_TEXT,
      unavailable: true,
    });
  });

  test('un texto con emoji escrito por la persona se conserva en citas multimedia', () => {
    const result = quotedBubbleContent(quoted({ kind: 'image', preview: '¡Qué foto 📷 tan chula!' }));
    expect(result.type?.label).toBe('Foto');
    expect(result.text).toBe('¡Qué foto 📷 tan chula!');
    expect(quotedBubbleContent(quoted({ kind: 'image', preview: '📷 Foto' })).text).toBe('');
    expect(quotedBubbleContent(quoted({ kind: 'voice', preview: '🎤 Audio' })).text).toBe('');
  });

  test('el mensaje del editor también admite kind y never queda vacío', () => {
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    const preview = read('src/components/whatsapp/conversation/QuotedPreview.svelte');
    expect(bubble).toContain('quoted={message.quoted}');
    expect(bubble).toContain('chatJid={message.chat_jid}');
    expect(preview).toContain('quotedBubbleContent');
    expect(preview).toContain('QUOTED_UNAVAILABLE_TEXT');
  });
});

describe('tamaño de fotos y vídeos por proporción', () => {
  test('vertical y horizontal respetan la proporción con máximos 330×360', () => {
    const vertical = mediaBox({ width: 600, height: 900 }, 'image');
    expect(vertical).toEqual({ width: 240, height: 360, crop: false, known: true });
    expect(vertical.height).toBeLessThanOrEqual(MEDIA_MAX_HEIGHT);
    const horizontal = mediaBox({ width: 1200, height: 600 }, 'image');
    expect(horizontal).toEqual({ width: 330, height: 165, crop: false, known: true });
    expect(horizontal.width).toBeLessThanOrEqual(MEDIA_MAX_WIDTH);
    expect(horizontal.height / horizontal.width).toBeCloseTo(0.5, 2);
  });

  test('mínimo razonable en fotos pequeñas y sin recorte en proporciones normales', () => {
    const tiny = mediaBox({ width: 40, height: 30 }, 'image');
    expect(tiny.crop).toBe(false);
    expect(tiny.width).toBeGreaterThanOrEqual(MEDIA_MIN_WIDTH);
    expect(tiny.height).toBeGreaterThanOrEqual(MEDIA_MIN_HEIGHT);
    expect(tiny.width / tiny.height).toBeCloseTo(40 / 30, 1);
  });

  test('proporciones extremas se limitan y se marcan para recorte', () => {
    const wide = mediaBox({ width: 4000, height: 300 }, 'image');
    expect(wide.crop).toBe(true);
    expect(wide.width).toBe(MEDIA_MAX_WIDTH);
    expect(wide.height).toBeLessThan(wide.width / 3);
    const tall = mediaBox({ width: 300, height: 4000 }, 'image');
    expect(tall.crop).toBe(true);
    expect(tall.height).toBe(MEDIA_MAX_HEIGHT);
    expect(tall.width).toBeLessThanOrEqual(MEDIA_MIN_WIDTH + 1);
  });

  test('sin medidas reserva 4:3 (foto) o 3:2 (vídeo)', () => {
    expect(mediaBox(null, 'image')).toEqual({ width: 288, height: 216, crop: false, known: false });
    expect(mediaBox({}, 'image').known).toBe(false);
    expect(mediaBox({ width: 0, height: 10 }, 'image').known).toBe(false);
    expect(mediaBox(null, 'video')).toEqual({ width: 288, height: 192, crop: false, known: false });
  });

  test('la caja se ajusta al hueco estrecho sin deformarse', () => {
    const box = mediaBox({ width: 1200, height: 600 }, 'image');
    const height = fittedMediaHeight(box, 165);
    expect(height).toBeCloseTo(82.5, 1);
    const estimate = estimateMessageHeight(photo('p', 1200, 600), { width: 800, inlineMeta: true });
    expect(estimate).toBe(4 + 24 + 2 + 165 + 4 + 24);
  });

  test('imagen y vídeo usan la caja proporcional y reservan espacio antes de cargar', () => {
    const image = read('src/components/whatsapp/conversation/ImageMedia.svelte');
    const video = read('src/components/whatsapp/conversation/VideoMedia.svelte');
    expect(image).toContain('mediaBoxForMessage(message, \'image\')');
    expect(image).toContain('mediaBoxStyle(box)');
    expect(image).toContain('box.crop');
    expect(video).toContain('mediaBoxForMessage(message, \'video\')');
    expect(video).toContain('mediaBoxStyle(box)');
    expect(video).not.toContain('h-48');
  });
});

describe('hora junto al texto y escala del texto en alturas', () => {
  test('texto corto con meta en línea es más bajo que el estimado en columna', () => {
    const short = msg('Hola');
    expect(estimateMessageHeight(short, { width: 800 })).toBe(70);
    expect(estimateMessageHeight(short, { width: 800, inlineMeta: true })).toBe(54);
    const long = msg('a'.repeat(300));
    expect(estimateMessageHeight(long, { width: 800, inlineMeta: true }))
      .toBeGreaterThan(estimateMessageHeight(long, { width: 800 }));
    const quote = msg('Hola', { quoted: { id: 'q', sender_name: 'Sofía', preview: 'Hola' } });
    expect(estimateMessageHeight(quote, { width: 800, inlineMeta: true })).toBe(100);
    const quoteWithThumb = msg('Hola', {
      quoted: { id: 'q', sender_name: 'Sofía', preview: '📷 Foto', kind: 'image', has_thumb: true },
    });
    expect(estimateMessageHeight(quoteWithThumb, { width: 800, inlineMeta: true })).toBe(108);
  });

  test('la escala del texto cambia la altura estimada de mensajes y citas', () => {
    const base = estimateMessageHeight(msg('Hola'), { width: 800, inlineMeta: true, scale: 1 });
    const large = estimateMessageHeight(msg('Hola'), { width: 800, inlineMeta: true, scale: 1.25 });
    expect(large).toBeGreaterThan(base);
    const normal = estimateMessageHeight(photo('p'), { width: 800, scale: 1 });
    expect(estimateMessageHeight(photo('p'), { width: 800, scale: 1.25 })).toBeGreaterThan(normal);
  });

  test('los componentes usan la escala con respaldo 1 y sin outline rectangular dentro', () => {
    for (const path of [
      'src/components/whatsapp/conversation/MessageBubble.svelte',
      'src/components/whatsapp/conversation/QuotedPreview.svelte',
      'src/components/whatsapp/conversation/Composer.svelte',
      'src/components/whatsapp/conversation/AudioMedia.svelte',
    ]) {
      expect(read(path)).toContain('var(--app-text-scale, 1)');
    }
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(bubble).toContain('flex-wrap');
    expect(bubble).toContain('self-end');
    expect(bubble).toContain('overflow-wrap: anywhere');
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain('focus:outline-none');
    expect(composer).toContain(':focus-within');
    expect(composer).toContain('0 0 0 2px var(--color-primary)');
  });
});

describe('caja de escribir', () => {
  test('un solo botón a la derecha alterna micrófono y enviar, y la cámara elige foto', () => {
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain('Escribe un mensaje…');
    expect(composer).toContain('Añade un comentario…');
    expect(composer).toContain('aria-label="Añadir foto"');
    expect(composer).toContain('name="image"');
    expect(composer).toContain('pickKind(\'image\')');
    expect(composer).not.toContain('photo_camera');
    expect(composer).not.toContain('Próximamente');
    expect(composer).not.toContain('Enviar foto o vídeo');
    expect(composer).toContain('aria-label="Grabar nota de voz"');
    expect(composer).toContain('aria-label="Enviar mensaje"');
    expect(composer).toContain('{#if showSend}');
    expect(composer).toContain('voice.start()');
    expect((composer.match(/type="submit"/g) ?? []).length).toBe(1);
    expect(composer).toContain('const showSend = $derived(hasText || hasAttachments)');
    expect(composer).toContain('prefers-reduced-motion: reduce');
  });
});

describe('botones de la cabecera por tipo de chat', () => {
  test('llamadas solo en directos y grupos; multimedia en todos; archivados solo desarchivar y buscar', () => {
    expect(callsAllowed('direct')).toBe(true);
    expect(callsAllowed('group')).toBe(true);
    expect(callsAllowed('channel')).toBe(false);
    expect(callsAllowed('broadcast')).toBe(false);
    expect(conversationHeaderActions({ kind: 'direct', archived: false })).toEqual({
      unarchive: false, videoCall: true, voiceCall: true, search: true, media: true,
    });
    expect(conversationHeaderActions({ kind: 'group', archived: false })).toEqual({
      unarchive: false, videoCall: true, voiceCall: true, search: true, media: true,
    });
    expect(conversationHeaderActions({ kind: 'channel' })).toEqual({
      unarchive: false, videoCall: false, voiceCall: false, search: true, media: true,
    });
    expect(conversationHeaderActions({ kind: 'broadcast' })).toEqual({
      unarchive: false, videoCall: false, voiceCall: false, search: true, media: true,
    });
    expect(conversationHeaderActions({ kind: 'direct', archived: true })).toEqual({
      unarchive: true, videoCall: false, voiceCall: false, search: true, media: false,
    });
  });

  test('la cabecera reutiliza el comando de Llamadas y abre Galería filtrada sin botones muertos', () => {
    const pane = read('src/components/whatsapp/conversation/ConversationPane.svelte');
    expect(pane).toContain("import { openOfficialCall } from '../../../scripts/f5-data'");
    expect(pane).toContain('openOfficialCall()');
    expect(pane).not.toContain('waOpenOfficialCall');
    expect(pane).not.toContain('Próximamente');
    expect(pane).not.toMatch(/<button[^>]*disabled[^>]*aria-label="(Iniciar videollamada|Llamar por voz|Archivos multimedia)/);
    expect(pane).toContain('openChatMedia(chat.jid)');
    expect(pane).toContain('conversationHeaderActions(chat)');
    expect(pane).toContain('aria-label="Buscar en este chat"');
  });
});

describe('aviso para abrir Multimedia filtrada por chat', () => {
  test('emite el objetivo y la navegación, y la galería lo recibe una sola vez', () => {
    const events: string[] = [];
    const prior = (globalThis as Record<string, unknown>).window;
    const listeners = new Map<string, Set<(event: Event) => void>>();
    (globalThis as Record<string, unknown>).window = {
      dispatchEvent: (event: Event) => {
        events.push(event.type);
        if (event.type === 'gallery-open-chat') {
          listeners.get(event.type)?.forEach((fn) => fn(event));
        }
        return true;
      },
      addEventListener: (type: string, fn: (event: Event) => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: (event: Event) => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    try {
      openChatMedia('chat-1');
      expect(events).toEqual(['gallery-open-chat', 'shell-navigate']);
      const seen: string[] = [];
      const off = onGalleryChatTarget((jid) => seen.push(jid));
      openChatMedia('chat-2');
      off();
      openChatMedia('chat-3');
      expect(seen).toEqual(['chat-1', 'chat-2']);
      expect(consumePendingGalleryChat()).toBe('chat-3');
    } finally {
      (globalThis as Record<string, unknown>).window = prior;
    }
  });

  test('la vista de Galería consume el filtro por chat al montar y lo limpia al desmontar', () => {
    const gallery = read('src/components/whatsapp/gallery/GalleryView.svelte');
    expect(gallery).toContain("import { onGalleryChatTarget } from '../../../scripts/conversation-media-link'");
    expect(gallery).toContain('onGalleryChatTarget((jid) => {');
    expect(gallery).toContain('chatJid = jid;');
    expect(gallery).toContain('stopGalleryTarget();');
  });
});
