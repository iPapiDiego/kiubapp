import type { Message, TypingPerson } from '../types/wa';

/** Grupo inventado con varias personas para ver autores y «escribiendo…». */
export const DEMO_GROUP_JID = '120363000000000003@g.us';

export const DEMO_GROUP_TYPING: TypingPerson[] = [
  { jid: '34611000001@s.whatsapp.net', name: 'Ana Torres' },
  { jid: '34611000002@s.whatsapp.net', name: 'Luis Vega' },
];

const PEOPLE: readonly (readonly [string, string])[] = [
  ['34611000001@s.whatsapp.net', 'Ana Torres'],
  ['34611000002@s.whatsapp.net', 'Luis Vega'],
  ['900000000000001@lid', 'Contacto sin nombre'],
  ['34611000004@s.whatsapp.net', ''],
  ['34611000005@s.whatsapp.net', 'Marta del Carmen Fernández de la Fuente y Villaseñor'],
];

function todayAt(minutes: number): number {
  const now = new Date();
  return Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0).getTime() / 1000)
    + minutes * 60;
}

function message(index: number, person: number, extra: Partial<Message> = {}): Message {
  const [jid, name] = PEOPLE[person] ?? PEOPLE[0]!;
  return {
    id: `demo-group-${index}`, chat_jid: DEMO_GROUP_JID, sender_jid: jid, sender_name: name,
    from_me: false, timestamp: todayAt(index), kind: 'text', text: null, caption: null,
    media: null, quoted: null, reactions: [], status: null, edited: false, starred: false,
    ...extra,
  };
}

const photo = { mime: 'image/svg+xml', size: 90_000, duration_s: 0, file_name: 'foto.svg', has_thumb: true, width: 600, height: 420 };
const file = { duration_s: 0, has_thumb: false, size: 42_000 };

function sample(): Message[] {
  return [
    message(1, 0, { text: '¿Quién viene el sábado?' }),
    message(2, 0, { text: 'Hay que reservar antes del jueves.', forwarded: 7 }),
    message(3, 1, { text: 'Yo voy. Mira https://example.com/reserva' }),
    message(4, 1, { kind: 'image', media: photo }),
    message(5, 2, { kind: 'image', media: photo, forwarded: 1 }),
    message(6, 2, { kind: 'voice', media: { ...file, mime: 'audio/ogg', file_name: '', duration_s: 12 } }),
    message(7, 3, { kind: 'document', media: { ...file, mime: 'application/pdf', file_name: 'menu.pdf' } }),
    message(8, 3, { kind: 'sticker', media: { ...file, mime: 'image/webp', file_name: '', duration_s: 3, has_sound: true } }),
    message(9, 4, { kind: 'video', media: { ...file, mime: 'video/mp4', file_name: 'playa.mp4', duration_s: 8, width: 640, height: 360 } }),
    message(10, 4, { kind: 'deleted' }),
    message(11, 0, {
      from_me: true, sender_jid: 'me@s.whatsapp.net', sender_name: 'Tú', text: 'Me apunto.', status: 'read',
    }),
    message(12, 0, {
      text: '¡Genial!', reactions: [{ emoji: '👍', count: 2, from_me: false }],
      quoted: { id: 'demo-group-11', sender_name: 'Tú', preview: 'Me apunto.' },
    }),
    message(13, 1, {
      text: 'Avisa a @34611000001 y a @34611000005, por favor.',
      quoted: {
        id: 'demo-group-1', sender_jid: '34611000001@s.whatsapp.net', sender_name: 'Ana Torres',
        preview: '¿Quién viene el sábado?',
      },
    }),
    message(14, 3, {
      kind: 'document',
      media: { ...file, mime: 'text/markdown', file_name: 'informe-errores-de-la-reserva-del-sabado.md' },
    }),
    message(15, 3, { kind: 'unsupported', view_once: true }),
  ];
}

/** `?grupo=grande` pide 500 mensajes de 50 personas para medir el desplazamiento. */
function large(): Message[] {
  return Array.from({ length: 500 }, (_, index) => {
    const person = Math.floor(index / 3) % 50;
    return message(index, 0, {
      sender_jid: `346220${String(person).padStart(5, '0')}@s.whatsapp.net`,
      sender_name: `Persona ${person + 1}`,
      timestamp: todayAt(0) + index,
      text: `Mensaje de prueba ${index + 1}`,
    });
  });
}

export function demoGroupMessages(): Message[] {
  const query = typeof window === 'undefined' ? '' : window.location.search;
  return new URLSearchParams(query).get('grupo') === 'grande' ? large() : sample();
}
