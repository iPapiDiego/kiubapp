import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import {
  buildExportDocument, EXPORT_BLOCKED_LOCKED, EXPORT_BLOCKED_PRESENTATION,
  EXPORT_EMPTY_MESSAGE, EXPORT_LONG_LINE_LIMIT, EXPORT_LONG_TEXT_LIMIT,
  exportBlockedReason, exportDayLabel, exportMediaLine, formatExportDate,
  isLongExportText,
} from '../../src/scripts/export-model';
import {
  EXPORT_REDUCED_MAX_SIDE, fitImageSize, prepareLocalPhoto, reduceLocalImage,
} from '../../src/scripts/export-photo';
import type { Message } from '../../src/types/wa';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

Bun.plugin({
  name: 'svelte-ssr-export-zone',
  setup(build) {
    build.onResolve({ filter: /(export-print\.svelte|chat-info-panel\.svelte|mentions\.svelte|conversation-links|ui\/Icon\.svelte)$/ }, ({ path }) => ({
      path, namespace: 'export-stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'export-stub' }, ({ path }) => {
      if (path.endsWith('ui/Icon.svelte')) {
        return {
          contents: 'export default function Icon($$renderer) { $$renderer.push("<span aria-hidden=\\"true\\"></span>"); }',
          loader: 'js',
        };
      }
      if (path.endsWith('export-print.svelte')) {
        return {
          contents: `export const exportState = { get document() { return globalThis.__exportDoc ?? null; }, get notice() { return globalThis.__exportNotice ?? null; } };
export function dismissExportNotice() { globalThis.__exportNotice = null; }`,
          loader: 'js',
        };
      }
      if (path.endsWith('conversation-links')) {
        return { contents: 'export async function openRichLink() {}', loader: 'js' };
      }
      if (path.endsWith('mentions.svelte')) {
        return { contents: 'export const mentionPerson = () => null;', loader: 'js' };
      }
      return { contents: 'export function openPerson() {}', loader: 'js' };
    });
    build.onLoad({ filter: /(ExportPrintZone|RichText)\.svelte$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const compiled = compile(source, { filename: path, generate: 'server' });
      return { contents: compiled.js.code, loader: 'js' };
    });
  },
});

const ExportPrintZone = (await import('../../src/components/whatsapp/export/ExportPrintZone.svelte'))
  .default;

const ts = (y: number, m: number, d: number, h = 12, min = 0): number =>
  Math.floor(new Date(y, m - 1, d, h, min).getTime() / 1000);

function msg(id: string, timestamp: number, extra: Partial<Message> = {}): Message {
  return {
    id,
    chat_jid: 'familia@g.us',
    sender_jid: 'ana@s.whatsapp.net',
    sender_name: 'Ana Pérez',
    from_me: false,
    timestamp,
    kind: 'text',
    text: null,
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: 'read',
    edited: false,
    starred: false,
    ...extra,
  };
}

describe('modelo de exportación a PDF', () => {
  test('ordena, agrupa por día, y pone chat, fecha de exportación y autor/hora', () => {
    const now = new Date(2026, 11, 26, 14, 5);
    const doc = buildExportDocument([
      msg('m2', ts(2026, 12, 25, 10, 2), { text: 'Segundo' }),
      msg('m1', ts(2026, 12, 24, 23, 59), { text: 'Primero', from_me: true }),
      msg('m3', ts(2026, 12, 26, 9, 0), { text: 'Tercero' }),
    ], { chatName: '  Familia Ejemplo  ', now });
    expect(doc.chatName).toBe('Familia Ejemplo');
    expect(doc.exportedAt).toBe('26 de diciembre de 2026, 14:05');
    expect(doc.days.map((day) => day.label)).toEqual([
      '24 de diciembre de 2026',
      '25 de diciembre de 2026',
      '26 de diciembre de 2026',
    ]);
    expect(doc.days.flatMap((day) => day.entries.map((entry) => entry.id))).toEqual(['m1', 'm2', 'm3']);
    expect(doc.days.flatMap((day) => day.entries.map((entry) => entry.author)))
      .toEqual(['Tú', 'Ana Pérez', 'Ana Pérez']);
    expect(doc.days[0]?.entries[0]?.clock).toBe('23:59');
    expect(doc.days[1]?.entries[0]?.clock).toBe('10:02');
    expect(doc.count).toBe(3);
    expect(formatExportDate(new Date(2026, 0, 2, 8, 7))).toBe('2 de enero de 2026, 08:07');
    expect(exportDayLabel(ts(2026, 9, 15))).toBe('15 de septiembre de 2026');
    expect(buildExportDocument([], { chatName: '', now }).chatName).toBe('Chat');
  });

  test('conserva texto con formato, cita, editado, reenviado, reacciones, enlace y dirección', () => {
    const doc = buildExportDocument([
      msg('m1', ts(2026, 12, 25, 10, 0), {
        kind: 'text',
        text: 'Hola *Ana* y _Luis_ -> https://example.com/a',
        quoted: { id: 'q1', sender_name: 'Luis Gómez', preview: '¿Vienes?', kind: 'text', available: true },
        edited: true,
        forwarded: 5,
        reactions: [
          { emoji: '❤️', count: 2, from_me: false },
          { emoji: '😂', count: 1, from_me: true },
          { emoji: '', count: 3, from_me: false },
          { emoji: '👍', count: 0, from_me: false },
        ],
        link: { url: 'https://example.com/a', domain: 'example.com', title: 'Ejemplo', description: 'Una web', has_thumb: false },
      }),
      msg('m2', ts(2026, 12, 25, 10, 1), { text: 'مرحبا، كيف حالك؟', sender_jid: 'yusuf@s.whatsapp.net', sender_name: 'يوسف' }),
      msg('m3', ts(2026, 12, 25, 10, 2), {
        text: 'Cita no disponible',
        quoted: { id: 'q2', sender_name: '', preview: '', kind: 'image', available: false },
      }),
    ], { chatName: 'Familia', now: new Date(2026, 11, 26, 14, 5) });
    const [first, rtl, missing] = doc.days[0]!.entries;
    expect(first?.text).toBe('Hola *Ana* y _Luis_ -> https://example.com/a');
    expect(first?.direction).toBe('ltr');
    expect(first?.quoted).toEqual({ sender: 'Luis Gómez', text: '¿Vienes?' });
    expect(first?.edited).toBe(true);
    expect(first?.forwarded).toBe('Reenviado muchas veces');
    expect(first?.reactions).toEqual([{ emoji: '❤️', count: 2 }, { emoji: '😂', count: 1 }]);
    expect(first?.link).toEqual({ title: 'Ejemplo', description: 'Una web', domain: 'example.com' });
    expect(first?.mediaLine).toBeNull();
    expect(first?.long).toBe(false);
    expect(rtl?.direction).toBe('rtl');
    expect(rtl?.author).toBe('يوسف');
    expect(missing?.quoted).toEqual({ sender: 'Mensaje', text: 'Mensaje no disponible' });
    expect(missing?.edited).toBe(false);
    expect(missing?.forwarded).toBeNull();
  });

  test('fotos reducidas solo con miniatura local; el resto, línea con tipo y nombre', () => {
    const image = (id: string, extra: Partial<Message> = {}) => msg(id, ts(2026, 12, 25), {
      kind: 'image',
      media: { mime: 'image/jpeg', size: 1200, duration_s: 0, file_name: 'playa.jpg', has_thumb: true },
      caption: 'La playa',
      ...extra,
    });
    const doc = buildExportDocument([
      image('img1'),
      image('img2', { id: 'img2', media: null, caption: null }),
      msg('vid', ts(2026, 12, 25), { kind: 'video', media: { mime: 'video/mp4', size: 9, duration_s: 18, file_name: 'clip.mp4', has_thumb: true }, caption: 'Vídeo del viaje' }),
      msg('aud', ts(2026, 12, 25), { kind: 'audio', media: { mime: 'audio/ogg', size: 9, duration_s: 12, file_name: 'canción.ogg', has_thumb: false } }),
      msg('voz', ts(2026, 12, 25), { kind: 'voice', media: { mime: 'audio/ogg', size: 9, duration_s: 14, file_name: '', has_thumb: false } }),
      msg('doc', ts(2026, 12, 25), { kind: 'document', media: { mime: 'application/pdf', size: 9, duration_s: 0, file_name: 'invitación.pdf', has_thumb: false }, caption: 'Aquí va' }),
      msg('stk', ts(2026, 12, 25), { kind: 'sticker', media: { mime: 'image/webp', size: 9, duration_s: 0, file_name: '', has_thumb: false } }),
      msg('enc', ts(2026, 12, 25), { kind: 'poll', caption: '¿Cine el viernes?' }),
      msg('ubi', ts(2026, 12, 25), { kind: 'location' }),
      msg('del', ts(2026, 12, 25), { kind: 'deleted', edited: true }),
      msg('uns', ts(2026, 12, 25), { kind: 'unsupported' }),
      msg('vista', ts(2026, 12, 25), { kind: 'image', view_once: true, text: 'No debe salir', media: null }),
      msg('vista2', ts(2026, 12, 25), { kind: 'text', view_once: true, text: 'Tampoco' }),
    ], { chatName: 'Familia', now: new Date(2026, 11, 26), photos: new Map([['img1', { url: 'data:image/jpeg;base64,AAAA', source: 'thumb' }]]) });
    const entries = doc.days[0]!.entries;
    const byId = (id: string) => entries.find((entry) => entry.id === id)!;
    expect(byId('img1').photo).toEqual({ url: 'data:image/jpeg;base64,AAAA', alt: 'La playa', source: 'thumb' });
    expect(byId('img1').mediaLine).toBeNull();
    expect(byId('img1').caption).toBe('La playa');
    expect(byId('img2').photo).toBeNull();
    expect(byId('img2').mediaLine).toBe('Foto');
    expect(byId('vid').mediaLine).toBe('Vídeo · clip.mp4');
    expect(byId('vid').caption).toBe('Vídeo del viaje');
    expect(byId('aud').mediaLine).toBe('Audio · canción.ogg');
    expect(byId('voz').mediaLine).toBe('Nota de voz · 0:14');
    expect(byId('doc').mediaLine).toBe('Documento · invitación.pdf');
    expect(byId('stk').mediaLine).toBe('Sticker');
    expect(byId('enc').mediaLine).toBe('Encuesta · ¿Cine el viernes?');
    expect(byId('enc').caption).toBeNull();
    expect(byId('ubi').mediaLine).toBe('Ubicación');
    expect(byId('del').mediaLine).toBe('Mensaje eliminado');
    expect(byId('del').edited).toBe(false);
    expect(byId('uns').mediaLine).toBe('Ábrelo en tu teléfono para verlo');
    // Los mensajes para ver una sola vez nunca se incluyen.
    expect(entries.some((entry) => entry.id === 'vista' || entry.id === 'vista2')).toBe(false);
    expect(doc.count).toBe(11);
    expect(exportMediaLine(msg('t', 0, { text: 'hola' }))).toBeNull();
    expect(exportMediaLine(msg('img3', 0, { kind: 'image', media: { mime: 'image/jpeg', size: 1, duration_s: 0, file_name: 'foto.jpg', has_thumb: false } }))).toBe('Foto · foto.jpg');
  });

  test('marca los textos largos y deja continuar solo a esos', () => {
    expect(isLongExportText('a'.repeat(EXPORT_LONG_TEXT_LIMIT), null)).toBe(false);
    expect(isLongExportText('a'.repeat(EXPORT_LONG_TEXT_LIMIT + 1), null)).toBe(true);
    expect(isLongExportText(Array(EXPORT_LONG_LINE_LIMIT + 1).fill('x').join('\n'), null)).toBe(true);
    expect(isLongExportText(Array(EXPORT_LONG_LINE_LIMIT).fill('x').join('\n'), null)).toBe(false);
    expect(isLongExportText(null, Array(EXPORT_LONG_LINE_LIMIT + 2).fill('y').join('\n'))).toBe(true);
  });

  test('motivos visibles al bloquear la exportación (X6)', () => {
    expect(exportBlockedReason(false, false)).toBeNull();
    expect(exportBlockedReason(true, false)).toBe(EXPORT_BLOCKED_PRESENTATION);
    expect(exportBlockedReason(true, false)).toContain('modo presentación');
    expect(exportBlockedReason(false, true)).toBe(EXPORT_BLOCKED_LOCKED);
    expect(exportBlockedReason(false, true)).toContain('bloqueada');
    expect(exportBlockedReason(true, true)).toBe(EXPORT_BLOCKED_LOCKED);
    expect(EXPORT_EMPTY_MESSAGE.length).toBeGreaterThan(0);
  });
});

describe('fotos locales: reducción a 1.200 px y respaldo', () => {
  test('fitImageSize respeta proporción y no amplía imágenes pequeñas', () => {
    expect(EXPORT_REDUCED_MAX_SIDE).toBe(1200);
    expect(fitImageSize(4000, 3000)).toEqual({ width: 1200, height: 900 });
    expect(fitImageSize(1000, 4000)).toEqual({ width: 300, height: 1200 });
    expect(fitImageSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitImageSize(0, Number.NaN)).toEqual({ width: 1, height: 1 });
    expect(fitImageSize(2400, 100, 1000)).toEqual({ width: 1000, height: 42 });
  });

  test('reduce con canvas, tolera canvas bloqueado y detecta archivo borrado', async () => {
    const prior = {
      Image: globalThis.Image,
      document: globalThis.document,
    };
    let mode: 'ok' | 'tainted' | 'error' = 'ok';
    let drawn = '';
    class FakeImage {
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 3000;
      naturalHeight = 2000;
      set src(value: string) {
        if (value.includes('borrada')) queueMicrotask(() => this.onerror?.());
        else queueMicrotask(() => this.onload?.());
      }
    }
    const fakeDocument = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: (_img: unknown, _x: number, _y: number, w: number, h: number) => {
            drawn = `${w}x${h}`;
          },
        }),
        toDataURL: () => {
          if (mode === 'tainted') throw new Error('SecurityError');
          return 'data:image/jpeg;base64,REDUCIDA';
        },
      }),
    };
    (globalThis as unknown as { Image: unknown }).Image = FakeImage;
    (globalThis as unknown as { document: unknown }).document = fakeDocument;
    try {
      expect(await prepareLocalPhoto({ url: 'asset://localhost/a.jpg', kind: 'preview' }))
        .toEqual({ status: 'ok', url: 'asset://localhost/a.jpg' });
      expect(await reduceLocalImage('asset://localhost/a.jpg'))
        .toEqual({ status: 'ok', url: 'data:image/jpeg;base64,REDUCIDA' });
      expect(drawn).toBe('1200x800');
      mode = 'tainted';
      expect(await reduceLocalImage('asset://localhost/a.jpg'))
        .toEqual({ status: 'reduce-failed', url: 'asset://localhost/a.jpg' });
      expect(await prepareLocalPhoto({ url: 'asset://localhost/borrada.jpg', kind: 'preview' }))
        .toEqual({ status: 'load-failed' });
      expect(await reduceLocalImage('asset://localhost/borrada.jpg'))
        .toEqual({ status: 'load-failed' });
    } finally {
      (globalThis as unknown as { Image: unknown }).Image = prior.Image;
      (globalThis as unknown as { document: unknown }).document = prior.document;
    }
  });
});

describe('componente ExportPrintZone (SSR real con Svelte)', () => {
  function docHtml(extra: Message[] = []): string {
    const g = globalThis as unknown as { __exportDoc?: unknown; __exportNotice?: unknown };
    g.__exportNotice = null;
    g.__exportDoc = buildExportDocument([
      msg('m1', ts(2026, 12, 25, 10, 2), {
        text: 'Hola *mundo* y <script>alert("x")</script> https://example.com/x',
        quoted: { id: 'q', sender_name: 'Luis', preview: '¿Vienes?', kind: 'text' },
        edited: true,
        forwarded: 1,
        reactions: [{ emoji: '❤️', count: 2, from_me: false }],
        link: { url: 'https://example.com/x', domain: 'example.com', title: 'Ejemplo', description: '', has_thumb: false },
      }),
      msg('m2', ts(2026, 12, 25, 10, 3), { text: 'مرحبا' }),
      msg('m3', ts(2026, 12, 25, 10, 4), {
        kind: 'image',
        media: { mime: 'image/jpeg', size: 10, duration_s: 0, file_name: 'foto.jpg', has_thumb: true },
        caption: 'Pie con *formato* y <b>etiquetas</b>',
      }),
      msg('m4', ts(2026, 12, 25, 10, 5), {
        kind: 'video',
        media: { mime: 'video/mp4', size: 10, duration_s: 3, file_name: 'clip.mp4', has_thumb: true },
      }),
      ...extra,
    ], {
      chatName: 'Familia <Ejemplo>',
      now: new Date(2026, 11, 26, 14, 5),
      photos: new Map([['m3', { url: 'data:image/jpeg;base64,AAAA', source: 'thumb' as const }]]),
    });
    return render(ExportPrintZone, { props: {} }).body;
  }

  test('pinta chat, fecha, días, autor, hora, cita, marcas, reacciones, foto y líneas', () => {
    const html = docHtml();
    expect(html).toContain('class="export-print-zone"');
    expect(html).toContain('data-private');
    expect(html).toContain('Familia &lt;Ejemplo>');
    expect(html).not.toContain('Familia <Ejemplo>');
    expect(html).toContain('Exportado el 26 de diciembre de 2026, 14:05');
    expect(html).toContain('25 de diciembre de 2026');
    expect(html).toContain('Ana Pérez');
    expect(html).toContain('10:02');
    expect(html).toContain('Editado');
    expect(html).toContain('Reenviado');
    expect(html).toContain('Luis');
    expect(html).toContain('¿Vienes?');
    expect(html).toContain('❤️ 2');
    expect(html).toContain('Ejemplo');
    expect(html).toContain('example.com');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('<img src="data:image/jpeg;base64,AAAA" alt="Pie con *formato* y &lt;b>etiquetas&lt;/b>"');
    expect(html).toContain('class="export-photo export-photo-thumb"');
    expect(html).toContain('Pie con');
    expect(html).toContain('class="font-bold');
    expect(html).toContain('Vídeo · clip.mp4');
    expect(html).toContain('Reenviado');
    expect(html).toContain('4 mensajes exportados');
  });

  test('el texto se escapa y nunca se inyecta como HTML (reutiliza RichText)', () => {
    const html = docHtml([msg('m5', ts(2026, 12, 25, 10, 6), {
      text: 'Malo <img src=x onerror=alert(1)> <script>alert(2)</script> **fin**',
    })]);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script>alert(2)&lt;/script>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)>');
    const source = read('src/components/whatsapp/export/ExportPrintZone.svelte');
    expect(source).not.toContain('{@html');
    expect(source).toContain("import RichText from '../conversation/RichText.svelte'");
    expect(source).toContain('<RichText text={entry.text} />');
    expect(source).toContain('<RichText text={entry.caption} />');
    expect(source).toContain('export-photo-{entry.photo.source}');
    expect(() => compile(source, { filename: 'ExportPrintZone.svelte', generate: 'client' })).not.toThrow();
  });

  test('foto local y miniatura llevan clases distintas; la miniatura no se amplía', () => {
    const g = globalThis as unknown as { __exportDoc?: unknown; __exportNotice?: unknown };
    g.__exportNotice = null;
    const doc = buildExportDocument([
      msg('local', ts(2026, 12, 25, 10, 0), {
        kind: 'image',
        caption: 'Local',
        media: { mime: 'image/jpeg', size: 10, duration_s: 0, file_name: 'local.jpg', has_thumb: true },
      }),
    ], {
      chatName: 'Familia',
      now: new Date(2026, 11, 26, 14, 5),
      photos: new Map([['local', { url: 'asset://localhost/wa-media/preview.jpg', source: 'local' }]]),
    });
    g.__exportDoc = doc;
    const html = render(ExportPrintZone, { props: {} }).body;
    expect(html).toContain('class="export-photo export-photo-local"');
    expect(html).toContain('<img src="asset://localhost/wa-media/preview.jpg" alt="Local"');
    const css = read('src/styles/export-print.css');
    const localRule = /\.export-photo-local img\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const thumbRule = /\.export-photo-thumb img\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(localRule).toContain('min(60%, 95mm)');
    expect(localRule).toContain('max-height: 70mm');
    expect(thumbRule).toContain('width: auto');
    expect(thumbRule).toContain('height: auto');
    expect(thumbRule).not.toContain('95mm');
    expect(thumbRule).not.toMatch(/(?:^|[\s;])width:\s*100%/);
    expect(thumbRule).toContain('max-width: 100%');
    g.__exportDoc = null;
  });

  test('X6/X7: el aviso de bloqueo o error se ve en pantalla y no lleva data-private', () => {
    const g = globalThis as unknown as { __exportDoc?: unknown; __exportNotice?: unknown };
    g.__exportDoc = null;
    g.__exportNotice = {
      text: 'No se puede exportar con el modo presentación activo. Apágalo para exportar.',
      error: true,
    };
    const html = render(ExportPrintZone, { props: {} }).body;
    expect(html).toContain('role="alert"');
    expect(html).toContain('export-screen-notice');
    expect(html).toContain('No se puede exportar con el modo presentación activo. Apágalo para exportar.');
    expect(html).toContain('aria-label="Descartar aviso"');
    expect(html).not.toContain('data-private');
    g.__exportNotice = null;
  });

  test('sin documento activo no pinta nada y la zona solo se ve al imprimir', () => {
    const g = globalThis as unknown as { __exportDoc?: unknown; __exportNotice?: unknown };
    g.__exportDoc = null;
    g.__exportNotice = null;
    expect(render(ExportPrintZone, { props: {} }).body).not.toContain('export-print-zone');
    const css = read('src/styles/export-print.css');
    expect(css).toMatch(/\.export-print-zone\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/@media print[\s\S]*\.export-print-zone\s*\{[^}]*display:\s*block\s*!important/);
    expect(css).toMatch(/break-inside:\s*avoid/);
    expect(css).toMatch(/\.export-entry-long\s*\{[^}]*break-inside:\s*auto/);
    expect(css).toContain('background: #ffffff');
    expect(css).toContain('color: #000000');
    expect(css).toContain('counter(page)');
    expect(css).toContain('counter(pages)');
    expect(read('src/styles/global.css')).toContain('@import "./export-print.css";');
  });

  test('la barra de selección tiene el botón Exportar a PDF sin tocar la selección', () => {
    const source = read('src/components/whatsapp/conversation/SelectionBar.svelte');
    expect(source).toContain('Exportar a PDF');
    expect(source).toContain("import { startExportPdf } from '../../../scripts/export-print.svelte'");
    expect(source).toContain('onclick={() => void startExportPdf()}');
    expect(source).toContain('disabled={chosen.length === 0}');
    expect(read('src/pages/index.astro')).toContain('<ExportPrintZone slot="overlay" client:only="svelte" />');
    const demo = read('tests/fixtures/export-pdf-demo.html');
    expect(demo).toContain('../../src/styles/export-print.css');
    expect(demo).toContain('window.print()');
    expect(demo).toContain('مرحبا');
  });
});
