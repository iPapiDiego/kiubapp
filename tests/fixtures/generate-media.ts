import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Message } from '../../src/types/wa';

const BASE = Math.floor(new Date(2026, 11, 20, 14, 30, 0).getTime() / 1000);
interface Sender {
  jid: string;
  name: string;
  senderJid: string;
  senderName: string;
}
const SOFIA: Sender = {
  jid: '34600000001@s.whatsapp.net',
  name: 'Sofía Martínez',
  senderJid: '34600000001@s.whatsapp.net',
  senderName: 'Sofía Martínez',
};
const MATEO: Sender = {
  jid: '34600000002@s.whatsapp.net',
  name: 'Mateo Rivera',
  senderJid: '34600000002@s.whatsapp.net',
  senderName: 'Mateo Rivera',
};
const FAMILIA: Sender = {
  jid: '120363000000000003@g.us',
  name: 'Familia',
  senderJid: '34600000099@s.whatsapp.net',
  senderName: 'Mamá',
};
const VIAJE: Sender = {
  jid: '120363000000000006@g.us',
  name: 'Viaje Costa Brava',
  senderJid: '34600000002@s.whatsapp.net',
  senderName: 'Mateo Rivera',
};
const LUCIA: Sender = {
  jid: VIAJE.jid,
  name: VIAJE.name,
  senderJid: '34600000007@s.whatsapp.net',
  senderName: 'Lucía',
};
const at = (year: number, month: number, day: number, hour: number, minute: number): number =>
  Math.floor(new Date(year, month, day, hour, minute, 0).getTime() / 1000);

function message(
  id: string,
  from: Sender,
  offsetSeconds: number,
  kind: Message['kind'],
  extra: Partial<Message> = {},
): Message {
  const media =
    kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'voice' || kind === 'document'
      ? {
          mime: kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/pdf',
          size: 1_800_000,
          duration_s: 0,
          file_name: '',
          has_thumb: kind !== 'document',
        }
      : null;
  return {
    id,
    chat_jid: from.jid,
    sender_jid: from.senderJid,
    sender_name: from.senderName,
    from_me: false,
    timestamp: BASE - offsetSeconds,
    kind,
    text: null,
    caption: null,
    media,
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...extra,
  };
}

const DAY = 86_400;
const gallery: Message[] = [];

const photos: [Sender, string][] = [
  [SOFIA, 'Atardecer en la cala'],
  [SOFIA, 'Desayuno con vistas'],
  [VIAJE, 'Fondo compartido'],
  [FAMILIA, 'Comida del domingo'],
  [SOFIA, 'Sendero al mirador'],
  [VIAJE, 'Aguas turquesa'],
  [MATEO, 'Café de camino'],
  [FAMILIA, 'Tarta de cumpleaños'],
];
photos.forEach(([sender, caption], index) => {
  const id = `g-photo-${String(index + 1).padStart(2, '0')}`;
  gallery.push(
    message(id, sender, index * 1800, 'image', {
      caption,
      media: {
        mime: 'image/jpeg',
        size: index === 2 ? 900_000 : 2_400_000 + index * 90_000,
        duration_s: 0,
        file_name: `IMG_202612${String(21 - (index % 18)).padStart(2, '0')}.jpg`,
        has_thumb: true,
      },
      starred: false,
    }),
  );
});

const videos: [Sender, string, number][] = [
  [VIAJE, 'Ruta en kayak', 48],
  [SOFIA, 'Atardecer desde el faro', 32],
  [VIAJE, 'Snorkel en la cala', 61],
];
videos.forEach(([sender, caption, duration], index) => {
  const id = `g-video-${String(index + 1).padStart(2, '0')}`;
  gallery.push(
    message(id, sender, DAY * (index + 1) + index * 600, 'video', {
      caption,
      media: {
        mime: 'video/mp4',
        size: 8_400_000 + index * 500_000,
        duration_s: duration,
        file_name: `VID_202611${20 - index}.mp4`,
        has_thumb: true,
      },
    }),
  );
});

const documents: [Sender, string, number][] = [
  [SOFIA, 'Itinerario_Costa_Brava.pdf', 2_516_582],
  [VIAJE, 'Reserva_Cala_Sa_Tuna.pdf', 911_360],
  [FAMILIA, 'Contrato_Alquiler.pdf', 1_258_291],
  [VIAJE, 'Recibo_Barca.pdf', 348_160],
];
documents.forEach(([sender, name, size], index) => {
  const id = `g-doc-${String(index + 1).padStart(2, '0')}`;
  gallery.push(
    message(id, sender, 3600 + index * 7200, 'document', {
      media: { mime: 'application/pdf', size, duration_s: 0, file_name: name, has_thumb: false },
    }),
  );
});

const links: [Sender, string, string][] = [
  [VIAJE, 'https://maps.example.com/cala-sa-tuna', 'Ubicación de la cala'],
  [FAMILIA, 'https://reservas.example.com/costa-brava', 'Reserva del apartamento'],
  [SOFIA, 'https://recetas.example.com/paella', 'Receta de paella'],
];
links.forEach(([sender, url, caption], index) => {
  const id = `g-link-${String(index + 1).padStart(2, '0')}`;
  gallery.push(message(id, sender, DAY * 2 + index * 900, 'text', { text: url, caption }));
});

gallery.push(
  message('g-audio-01', SOFIA, 600, 'audio', {
    caption: 'Nota de voz',
    media: { mime: 'audio/ogg', size: 320_000, duration_s: 42, file_name: 'AUD-0042.ogg', has_thumb: false },
  }),
  message('g-audio-02', MATEO, DAY * 2 + 3600, 'voice', {
    media: { mime: 'audio/ogg', size: 180_000, duration_s: 19, file_name: 'AUD-0019.ogg', has_thumb: false },
  }),
);

for (let index = 0; index < 28; index += 1) {
  const sender = [SOFIA, MATEO, FAMILIA, VIAJE][index % 4]!;
  const id = `g-extra-${String(index + 1).padStart(2, '0')}`;
  const dayOffset = 3 + index * 2;
  gallery.push(
    message(id, sender, dayOffset * DAY + index * 900, 'image', {
      caption: `Recuerdo ${index + 1}`,
      media: {
        mime: 'image/jpeg',
        size: 1_600_000 + index * 30_000,
        duration_s: 0,
        file_name: `IMG_202611${String(28 - index).padStart(2, '0')}.jpg`,
        has_thumb: true,
      },
    }),
  );
}

const starred: Message[] = [
  message('s-01', SOFIA, 0, 'image', {
    text: null,
    caption: 'Mira estas fotos de la cala y del desayuno de esta mañana.',
    media: {
      mime: 'image/jpeg',
      size: 2_600_000,
      duration_s: 0,
      file_name: 'Cala_Sa_Tuna.jpg',
      has_thumb: true,
    },
    starred: true,
  }),
  message('s-02', MATEO, DAY, 'text', {
    timestamp: at(2026, 11, 19, 18, 15),
    text: 'Código de reserva del apartamento en Begur: CB-4920 · Check-in desde las 15:00.',
    starred: true,
  }),
  message('s-03', SOFIA, DAY * 3, 'text', {
    timestamp: at(2026, 11, 18, 10, 15),
    text: 'Nos vemos a las 18:30 en el mirador de la cala.',
    starred: true,
  }),
  message('s-04', LUCIA, DAY * 4, 'document', {
    timestamp: at(2026, 11, 17, 9, 30),
    media: {
      mime: 'application/pdf',
      size: 2_516_582,
      duration_s: 0,
      file_name: 'Itinerario_Costa_Brava.pdf',
      has_thumb: false,
    },
    starred: true,
  }),
];

const dir = fileURLToPath(new URL('.', import.meta.url));
writeFileSync(`${dir}gallery.json`, JSON.stringify(gallery));
writeFileSync(`${dir}starred.json`, JSON.stringify(starred));
console.log(`gallery=${gallery.length} starred=${starred.length}`);
