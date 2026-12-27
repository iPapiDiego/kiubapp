import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { compileComponent, settle } from '../fixtures/svelte-script-harness';
import { chatPreview } from '../../src/scripts/chat-preview';
import { copyTextFor } from '../../src/scripts/conversation-media';
import { messagePreview } from '../../src/scripts/conversation-logic';
import { exportMediaLine } from '../../src/scripts/export-model';
import { messagePreviewText } from '../../src/scripts/media-format';
import { quotedPreviewContent } from '../../src/scripts/quoted-logic';
import {
  contactCandidates, isPersonJid, toggleContact, MAX_SHARED_CONTACTS,
} from '../../src/scripts/rich-contacts';
import { RichOutbox } from '../../src/scripts/rich-outbox';
import {
  RICH_SEND_FALLBACK, STICKER_FORMAT_ERROR, richErrorMessage,
} from '../../src/scripts/rich-send';
import {
  applyPollVote, nextPollSelection, pollBarPercent, pollVotesLabel, selectedPollIndexes,
} from '../../src/scripts/rich-poll';
import {
  blocksFormEnter, createAttemptGuard,
} from '../../src/scripts/rich-window';
import { holdSend } from '../../src/scripts/undo-send';
import { richCopyText, richSummary, hasRichData } from '../../src/scripts/rich-message';
import type { Message } from '../../src/types/wa';
import type { MessagePoll } from '../../src/types/rich';

const ROOT = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

Bun.plugin({
  name: 'svelte-ssr-rich-ui',
  setup(build) {
    build.onResolve({ filter: /Icon\.svelte$/ }, () => ({ path: 'icon', namespace: 'rich-icon' }));
    build.onLoad({ filter: /.*/, namespace: 'rich-icon' }, () => ({
      contents: 'export default function Icon($$renderer) { $$renderer.push("<span aria-hidden=\\"true\\"></span>"); }',
      loader: 'js',
    }));
    build.onResolve({ filter: /StatusRow\.svelte$/ }, () => ({ path: 'row', namespace: 'rich-row' }));
    build.onLoad({ filter: /.*/, namespace: 'rich-row' }, () => ({
      contents: 'export default function StatusRow($$renderer) { $$renderer.push(""); }',
      loader: 'js',
    }));
    build.onLoad({
      filter: /components\/whatsapp\/(conversation|status)\/(StickerPanel|PollComposer|LocationDialog|ContactPicker|PollCard|LocationCard|ContactCard|RichBubble|StatusPhotoDialog|StatusListPane)\.svelte$/,
    }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const compiled = compile(source, { filename: path, generate: 'server' });
      return { contents: compiled.js.code, loader: 'js' };
    });
  },
});

const PollCard = (await import('../../src/components/whatsapp/conversation/PollCard.svelte')).default;
const LocationCard = (await import('../../src/components/whatsapp/conversation/LocationCard.svelte')).default;
const ContactCard = (await import('../../src/components/whatsapp/conversation/ContactCard.svelte')).default;
const PollComposer = (await import('../../src/components/whatsapp/conversation/PollComposer.svelte')).default;
const LocationDialog = (await import('../../src/components/whatsapp/conversation/LocationDialog.svelte')).default;
const ContactPicker = (await import('../../src/components/whatsapp/conversation/ContactPicker.svelte')).default;
const StickerPanel = (await import('../../src/components/whatsapp/conversation/StickerPanel.svelte')).default;
const StatusPhotoDialog = (await import('../../src/components/whatsapp/status/StatusPhotoDialog.svelte')).default;
const StatusListPane = (await import('../../src/components/whatsapp/status/StatusListPane.svelte')).default;
const RichBubble = (await import('../../src/components/whatsapp/conversation/RichBubble.svelte')).default;

function msg(extra: Partial<Message> = {}): Message {
  return {
    id: 'm1', chat_jid: '34600000001@s.whatsapp.net', sender_jid: '34600000001@s.whatsapp.net',
    sender_name: 'Ana', from_me: false, timestamp: 1_800_000_000, kind: 'text', text: null,
    caption: null, media: null, quoted: null, reactions: [], status: 'sent', edited: false,
    starred: false, ...extra,
  };
}

const POLL: MessagePoll = {
  question: '¿Dónde comemos?',
  options: [
    { name: 'Casa', votes: 1, mine: false },
    { name: 'Fuera', votes: 2, mine: true },
  ],
  multiple: false,
  voters: 3,
};

describe('vistas previas con el dato útil y mensajes antiguos igual', () => {
  test('encuesta: pregunta en cita, copia, exportación y vistas previas', () => {
    const poll = msg({ kind: 'poll', poll: POLL });
    expect(richSummary(poll)).toBe('¿Dónde comemos?');
    expect(hasRichData(poll)).toBe(true);
    expect(messagePreview(poll)).toBe('¿Dónde comemos?');
    expect(messagePreviewText(poll)).toBe('¿Dónde comemos?');
    expect(copyTextFor(poll)).toBe('¿Dónde comemos?');
    expect(richCopyText(poll)).toBe('¿Dónde comemos?');
    expect(exportMediaLine(poll)).toBe('Encuesta · ¿Dónde comemos?');
    expect(quotedPreviewContent(poll, 'Encuesta')).toEqual({
      type: { icon: 'data_object', label: 'Encuesta' }, text: '¿Dónde comemos?', thumbnail: false,
    });
    expect(chatPreview({ kind: 'poll', preview: '¿Dónde comemos?', from_me: false, timestamp: 1, status: null }))
      .toEqual({ icon: 'data_object', text: '¿Dónde comemos?' });
  });

  test('ubicación: nombre, dirección y coordenadas; sin nombre usa coordenadas', () => {
    const location = msg({
      kind: 'location',
      location: { latitude: 19.4326, longitude: -99.1332, name: 'Zócalo', address: 'Centro' },
    });
    expect(messagePreview(location)).toBe('Zócalo');
    expect(copyTextFor(location)).toBe('Zócalo\nCentro\n19.4326, -99.1332');
    expect(exportMediaLine(location)).toBe('Ubicación · Zócalo');
    expect(quotedPreviewContent(location, 'Ubicación').text).toBe('Zócalo');
    expect(chatPreview({ kind: 'location', preview: 'Zócalo', from_me: false, timestamp: 1, status: null }))
      .toEqual({ icon: 'location_on', text: 'Zócalo' });
    const unnamed = msg({
      kind: 'location',
      location: { latitude: 19.4326, longitude: -99.1332, name: '', address: '' },
    });
    expect(messagePreview(unnamed)).toBe('19.4326, -99.1332');
    expect(exportMediaLine(unnamed)).toBe('Ubicación · 19.4326, -99.1332');
  });

  test('contactos: nombres y teléfonos al copiar; resumen con el primer nombre', () => {
    const contact = msg({
      kind: 'contact',
      contacts: [
        { name: 'Ana', phones: [{ number: '+34 600 111 222', wa_id: '34600111222' }] },
        { name: 'Luis', phones: [{ number: '+34 600 333 444', wa_id: '' }] },
      ],
    });
    expect(messagePreview(contact)).toBe('Ana y 1 más');
    expect(copyTextFor(contact)).toContain('Ana\n+34 600 111 222');
    expect(copyTextFor(contact)).toContain('Luis\n+34 600 333 444');
    expect(exportMediaLine(contact)).toBe('Contacto · Ana y 1 más');
    expect(quotedPreviewContent(contact, 'Contacto').text).toBe('Ana y 1 más');
    expect(chatPreview({ kind: 'contact', preview: 'Ana', from_me: false, timestamp: 1, status: null }))
      .toEqual({ icon: 'person', text: 'Ana' });
  });

  test('mensajes antiguos sin datos conservan la etiqueta de siempre', () => {
    for (const kind of ['poll', 'location', 'contact'] as const) {
      const old = msg({ kind });
      expect(hasRichData(old)).toBe(false);
      expect(richSummary(old)).toBe('');
      expect(copyTextFor(old)).toBe('');
      expect(quotedPreviewContent(old, kind === 'poll' ? 'Encuesta' : kind === 'location' ? 'Ubicación' : 'Contacto').text).toBe('');
    }
    expect(exportMediaLine(msg({ kind: 'poll' }))).toBe('Encuesta');
    expect(exportMediaLine(msg({ kind: 'location' }))).toBe('Ubicación');
    expect(exportMediaLine(msg({ kind: 'contact' }))).toBe('Contacto');
    expect(chatPreview({ kind: 'poll', preview: 'Encuesta', from_me: false, timestamp: 1, status: null }))
      .toEqual({ icon: 'data_object', text: 'Encuesta' });
  });
});

describe('reglas de voto optimista', () => {
  test('marca, cambia y retira el voto sin inventar opciones', () => {
    expect(selectedPollIndexes(POLL)).toEqual([1]);
    const moved = applyPollVote(POLL, [0]);
    expect(moved.options.map((o) => [o.name, o.votes, o.mine])).toEqual([
      ['Casa', 2, true], ['Fuera', 1, false],
    ]);
    expect(moved.voters).toBe(3);
    const first = applyPollVote({ ...POLL, options: POLL.options.map((o) => ({ ...o, mine: false })), voters: 1 }, [1]);
    expect(first.voters).toBe(2);
    expect(first.options[1]?.votes).toBe(3);
    const withdrawn = applyPollVote(POLL, []);
    expect(withdrawn.options.map((o) => [o.votes, o.mine])).toEqual([[1, false], [1, false]]);
    expect(withdrawn.voters).toBe(2);
    expect(nextPollSelection(POLL, 0)).toEqual([0]);
    const multiple = { ...POLL, multiple: true };
    expect(nextPollSelection(multiple, 0)).toEqual([0, 1]);
    expect(nextPollSelection(multiple, 1)).toEqual([]);
  });

  test('barras proporcionales y texto de votos', () => {
    expect(pollBarPercent(1, 4)).toBe(25);
    expect(pollBarPercent(0, 4)).toBe(0);
    expect(pollBarPercent(4, 0)).toBe(0);
    expect(pollBarPercent(9, 3)).toBe(100);
    expect([0, 1, 2, 7].map(pollVotesLabel)).toEqual(['0 votos', '1 voto', '2 votos', '7 votos']);
  });
});

describe('PollCard con estado reactivo real', () => {
  const scope = globalThis as unknown as { __pollVote?: (options: number[]) => Promise<Message> };
  let mounted: { set(props: Record<string, unknown>): void; read(): any; stop(): void } | null = null;

  type CardProps = { message: Message; readOnly: boolean; onvoted?: (message: Message) => void };
  let mount: (props: CardProps) => typeof mounted;
  const voteMock = {
    calls: [] as number[][],
    impl: null as null | ((options: number[]) => Promise<Message>),
  };
  const stub = `data:text/javascript;base64,${Buffer.from(
    `export function voteInPoll(_chat, _id, options) { return globalThis.__pollVote(options); }`,
  ).toString('base64')}`;

  test('compileComponent monta el script real', async () => {
    scope.__pollVote = (options) => { voteMock.calls.push(options); return voteMock.impl!(options); };
    mount = await compileComponent<CardProps>(
      'src/components/whatsapp/conversation/PollCard.svelte',
      '({ shown: shown, error: error, pending: pending, choose: choose })',
      {
        '../../../scripts/rich-send': stub,
        '../../ui/Icon.svelte': `data:text/javascript;base64,${Buffer.from('export default function Icon() {}').toString('base64')}`,
      },
    ) as unknown as typeof mount;
  });

  afterEach(() => {
    mounted?.stop();
    mounted = null;
    voteMock.calls = [];
    voteMock.impl = null;
  });

  test('el voto se marca al momento y vuelve atrás si falla', async () => {
    let rejectVote!: (error: unknown) => void;
    voteMock.impl = () => new Promise<Message>((_, reject) => { rejectVote = reject; });
    mounted = mount({ message: msg({ kind: 'poll', poll: POLL }), readOnly: false })!;
    expect(mounted.read().shown.options[0]).toEqual({ name: 'Casa', votes: 1, mine: false });
    const result = mounted.read().choose(0);
    await settle();
    expect(voteMock.calls).toEqual([[0]]);
    expect(mounted.read().shown.options[0]).toEqual({ name: 'Casa', votes: 2, mine: true });
    expect(mounted.read().shown.options[1]).toEqual({ name: 'Fuera', votes: 1, mine: false });
    expect(mounted.read().pending).toBe(true);
    rejectVote(new Error('sin red'));
    await result;
    await settle();
    expect(mounted.read().error).toBe('No se pudo votar. Inténtalo de nuevo.');
    expect(mounted.read().shown.options).toEqual(POLL.options);
    expect(mounted.read().pending).toBe(false);
  });

  test('con éxito queda la encuesta confirmada y un mensaje nuevo limpia lo optimista', async () => {
    const confirmed: MessagePoll = {
      ...POLL,
      options: [{ name: 'Casa', votes: 2, mine: true }, { name: 'Fuera', votes: 1, mine: false }],
    };
    const voted: Message[] = [];
    voteMock.impl = async () => msg({ kind: 'poll', poll: confirmed });
    mounted = mount({
      message: msg({ kind: 'poll', poll: POLL }), readOnly: false,
      onvoted: (message) => voted.push(message),
    })!;
    await mounted.read().choose(0);
    await settle();
    expect(mounted.read().error).toBe('');
    expect(mounted.read().shown).toEqual(confirmed);
    expect(voted).toHaveLength(1);
    const newer: MessagePoll = {
      ...confirmed,
      options: [{ name: 'Casa', votes: 3, mine: true }, { name: 'Fuera', votes: 1, mine: false }],
      voters: 4,
    };
    mounted.set({ message: msg({ kind: 'poll', poll: newer }), readOnly: false });
    expect(mounted.read().shown).toEqual(newer);
  });
});

describe('utilidades de las ventanas', () => {
  test('Intro en un campo no envía; en botón o textarea sí se deja pasar', () => {
    expect(blocksFormEnter({ key: 'Enter', target: { tagName: 'INPUT' } } as unknown as KeyboardEvent)).toBe(true);
    expect(blocksFormEnter({ key: 'Enter', target: { tagName: 'TEXTAREA' } } as unknown as KeyboardEvent)).toBe(false);
    expect(blocksFormEnter({ key: 'Enter', target: { tagName: 'BUTTON' } } as unknown as KeyboardEvent)).toBe(false);
    expect(blocksFormEnter({ key: 'a', target: { tagName: 'INPUT' } } as unknown as KeyboardEvent)).toBe(false);
  });

  test('un intento cancelado ignora respuestas tardías', () => {
    const guard = createAttemptGuard();
    const first = guard.start();
    expect(guard.active(first)).toBe(true);
    guard.cancel();
    expect(guard.active(first)).toBe(false);
    const second = guard.start();
    expect(guard.active(second)).toBe(true);
    expect(guard.active(first)).toBe(false);
  });

  test('errores legibles sin códigos ni datos', () => {
    expect(richErrorMessage('media_offline')).toContain('Sin conexión');
    expect(richErrorMessage('media_too_large')).toBe(STICKER_FORMAT_ERROR);
    expect(richErrorMessage('media_unsupported_format')).toBe(STICKER_FORMAT_ERROR);
    expect(richErrorMessage(new Error('x'))).toBe(RICH_SEND_FALLBACK);
  });

  test('contactos: solo personas, sin repetir y máximo 10', () => {
    expect(isPersonJid('34600111222@s.whatsapp.net')).toBe(true);
    expect(isPersonJid('34600111222@lid')).toBe(true);
    expect(isPersonJid('120363000000000001@g.us')).toBe(false);
    expect(isPersonJid('abc@newsletter')).toBe(false);
    const list = contactCandidates([
      { jid: '1@s.whatsapp.net', name: 'Ana', kind: 'direct', last: null, unread: 0, pinned: false, archived: false, muted: false, favorite: false },
      { jid: '1@s.whatsapp.net', name: 'Ana bis', kind: 'direct', last: null, unread: 0, pinned: false, archived: false, muted: false, favorite: false },
      { jid: '2@g.us', name: 'Grupo', kind: 'group', last: null, unread: 0, pinned: false, archived: false, muted: false, favorite: false },
    ]);
    expect(list).toEqual([{ jid: '1@s.whatsapp.net', name: 'Ana' }]);
    let chosen: string[] = [];
    for (let i = 0; i < MAX_SHARED_CONTACTS; i += 1) {
      const result = toggleContact(chosen, `${i}@s.whatsapp.net`);
      expect(result.limited).toBe(false);
      chosen = result.selected;
    }
    expect(chosen).toHaveLength(10);
    expect(toggleContact(chosen, '99@s.whatsapp.net')).toEqual({ selected: chosen, limited: true });
    expect(toggleContact(chosen, '0@s.whatsapp.net').selected).toHaveLength(9);
  });
});

describe('RichOutbox libera el texto retenido del chat antes de enviar', () => {
  test('releaseSend(jid) va delante de la tarea nueva', async () => {
    const order: string[] = [];
    holdSend('chat-d4', 30, () => { order.push('texto'); }, () => {});
    const box = new RichOutbox();
    await box.run('chat-d4', 'id-d4', async () => { order.push('nuevo'); return 1; });
    expect(order).toEqual(['texto', 'nuevo']);
  });
});

describe('componentes nuevos: compilan y pintan lo pedido', () => {
  const files = [
    'src/components/whatsapp/conversation/StickerPanel.svelte',
    'src/components/whatsapp/conversation/PollComposer.svelte',
    'src/components/whatsapp/conversation/LocationDialog.svelte',
    'src/components/whatsapp/conversation/ContactPicker.svelte',
    'src/components/whatsapp/conversation/PollCard.svelte',
    'src/components/whatsapp/conversation/LocationCard.svelte',
    'src/components/whatsapp/conversation/ContactCard.svelte',
    'src/components/whatsapp/conversation/RichBubble.svelte',
    'src/components/whatsapp/status/StatusPhotoDialog.svelte',
  ];

  test('todos compilan en cliente y no pasan de 500 líneas', () => {
    for (const file of files) {
      const source = read(file);
      const compiled = compile(source, { filename: file, generate: 'client' });
      expect(compiled.js.code.length, file).toBeGreaterThan(0);
      expect(source.split('\n').length, file).toBeLessThanOrEqual(500);
    }
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(bubble.split('\n').length).toBeLessThanOrEqual(500);
    expect(bubble).toContain('isRichBubbleMessage(message)');
    expect(bubble).toContain('<RichBubble');
    expect(bubble).toContain('{:else if isMedia}');
  });

  test('PollCard: pregunta, número y barra por opción, nota de votos y sin HTML', () => {
    const html = render(PollCard, {
      props: { message: msg({ kind: 'poll', poll: POLL }), readOnly: false },
    }).body;
    expect(html).toContain('Encuesta');
    expect(html).toContain('¿Dónde comemos?');
    expect(html).toContain('Casa');
    expect(html).toContain('Fuera');
    expect(html).toContain('3 votos');
    expect(html).toContain('Pueden faltar votos anteriores a vincular este equipo.');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('width: 67%');
    expect(html).toContain('width: 33%');
    expect(html).toMatch(/data-private/);
    const hostile = render(PollCard, {
      props: {
        message: msg({ kind: 'poll', poll: { ...POLL, question: '<img src=x onerror=alert(1)>' } }),
        readOnly: false,
      },
    }).body;
    expect(hostile).toContain('&lt;img src=x onerror=alert(1)>');
    expect(hostile).not.toContain('<img src=x');
  });

  test('RichBubble elige la tarjeta y ofrece Reintentar en fallos propios', () => {
    const failed = render(RichBubble, {
      props: {
        message: msg({ id: '0123456789AB41238000000000000001', kind: 'poll', poll: POLL, from_me: true, status: 'failed' }),
        readOnly: false,
        retrying: false,
      },
    }).body;
    expect(failed).toContain('¿Dónde comemos?');
    expect(failed).toContain('No se envió');
    expect(failed).toContain('Reintentar');
    const old = render(RichBubble, {
      props: { message: msg({ kind: 'poll' }), readOnly: false, retrying: false },
    }).body;
    expect(old).not.toContain('¿Dónde comemos?');
  });

  test('LocationCard: nombre, coordenadas y «Abrir en mapas»', () => {
    const html = render(LocationCard, {
      props: {
        message: msg({
          kind: 'location',
          location: { latitude: 19.4326, longitude: -99.1332, name: '<b>Casa</b>', address: 'Calle 1' },
        }),
      },
    }).body;
    expect(html).toContain('&lt;b>Casa&lt;/b>');
    expect(html).toContain('Calle 1');
    expect(html).toContain('19.4326, -99.1332');
    expect(html).toContain('Abrir en mapas');
    expect(html).toMatch(/data-private/);
  });

  test('ContactCard: nombre, número, copiar y abrir chat solo si hay wa_id', () => {
    const html = render(ContactCard, {
      props: {
        message: msg({
          kind: 'contact',
          contacts: [
            { name: 'Ana <script>', phones: [{ number: '+34 600 111 222', wa_id: '34600111222' }] },
            { name: 'Luis', phones: [{ number: '+34 600 333 444', wa_id: 'malo' }] },
          ],
        }),
      },
    }).body;
    expect(html).toContain('Ana &lt;script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Copiar número');
    expect(html.match(/Abrir chat/g)).toHaveLength(1);
    expect(html).toContain('+34 600 111 222');
    expect(html).toMatch(/data-private/);
  });

  test('PollComposer: campos, opciones y envío explícito', () => {
    const html = render(PollComposer, {
      props: { chatJid: '1@s.whatsapp.net', replyTo: null, onclose: () => {} },
    }).body;
    for (const text of ['Encuesta', 'Pregunta', 'Opción 1', 'Opción 2', 'Permitir varias respuestas', 'Enviar encuesta']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('type="submit" disabled=""');
  });

  test('LocationDialog y ContactPicker: textos del contrato', () => {
    const location = render(LocationDialog, {
      props: { chatJid: '1@s.whatsapp.net', replyTo: null, onclose: () => {} },
    }).body;
    expect(location).toContain('Ubicación');
    expect(location).toContain('Pega un enlace de mapas o coordenadas');
    expect(location).toContain('Nombre (opcional)');
    expect(location).toContain('Enviar ubicación');
    const contacts = render(ContactPicker, {
      props: { chatJid: '1@s.whatsapp.net', replyTo: null, onclose: () => {} },
    }).body;
    expect(contacts).toContain('Enviar contactos');
    expect(contacts).toContain('Buscar contacto');
    expect(contacts).toContain('0 de 10');
  });

  test('StickerPanel: textos, carga diferida, reducir movimiento y soltar imágenes', () => {
    const source = read('src/components/whatsapp/conversation/StickerPanel.svelte');
    for (const text of ['Stickers', 'Recientes', 'Guardados', 'Añadir sticker', 'Guardar sticker', 'Quitar de guardados', 'Aún no hay stickers']) {
      expect(source).toContain(text);
    }
    expect(read('src/scripts/rich-send.ts')).toContain('Usa un .webp de hasta 512 px y 1 MB (500 KB si es fijo).');
    expect(source).toContain('STICKER_FORMAT_ERROR');
    expect(source).toContain('IntersectionObserver');
    expect(source).toContain("matchMedia('(prefers-reduced-motion: reduce)')");
    expect(source).toContain('stillFrame');
    expect(source).toContain('revokeObjectUrl');
    expect(source).toContain('waStickerOpen');
    expect(source).toContain('waStickerImport');
    const html = render(StickerPanel, {
      props: { chatJid: '1@s.whatsapp.net', replyTo: null, onclose: () => {} },
    }).body;
    expect(html).toContain('Stickers');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Añadir sticker');
    expect(html).toContain('Recientes');
    expect(html).toContain('Guardados');
  });

  test('StatusPhotoDialog: foto, texto opcional y publicar', () => {
    const html = render(StatusPhotoDialog, { props: { onclose: () => {} } }).body;
    for (const text of ['Estado con foto', 'Elegir foto', 'Texto (opcional)', 'Publicar']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('type="submit" disabled=""');
  });

  test('StatusListPane: «Mi estado» con foto, estado propio visible y eliminar', () => {
    const own = [{
      jid: '34600000001@s.whatsapp.net', name: 'Tú',
      items: [{ id: 's1', kind: 'image' as const, text: 'Mi foto', background: null, timestamp: 1_800_000_000, viewed: true }],
    }];
    const html = render(StatusListPane, {
      props: {
        recent: [], viewed: [], own, newCount: 0, selectedJid: null, now: 1_800_000_050,
        onselect: () => {}, oncompose: () => {},
      },
    }).body;
    expect(html).toContain('Mi estado');
    expect(html).toContain('Estado con foto');
    expect(html).toContain('Mi foto');
    expect(html).toContain('Eliminar estado');
  });
});
