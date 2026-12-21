import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type {
  WaCall,
  WaCommunity,
  WaProfile,
  WaStatusGroup,
} from '../../src/types/wa';

const at = (month: number, day: number, hour: number, minute: number): number =>
  Math.floor(new Date(2026, month, day, hour, minute, 0).getTime() / 1000);
const DEC = 11;

const profile: WaProfile = {
  name: 'Alex Mendoza',
  about: 'Diseñando interfaces y escapadas a la costa',
  phone_formatted: '+34 612 489 310',
  avatar: null,
};

const last = (preview: string, timestamp: number, fromMe = false) => ({
  preview,
  from_me: fromMe,
  timestamp,
  status: null,
});

const calls: WaCall[] = [
  {
    id: 'call-01',
    chat_jid: '34600000001@s.whatsapp.net',
    name: 'Sofía Martínez',
    direction: 'out',
    kind: 'video',
    timestamp: at(DEC, 20, 13, 10),
    duration_s: 1104,
  },
  {
    id: 'call-02',
    chat_jid: '34600000001@s.whatsapp.net',
    name: 'Sofía Martínez',
    direction: 'in',
    kind: 'voice',
    timestamp: at(DEC, 16, 19, 45),
    duration_s: 432,
  },
  {
    id: 'call-03',
    chat_jid: '34600000001@s.whatsapp.net',
    name: 'Sofía Martínez',
    direction: 'out',
    kind: 'video',
    timestamp: at(DEC, 12, 11, 20),
    duration_s: 1445,
  },
  {
    id: 'call-04',
    chat_jid: '34600000002@s.whatsapp.net',
    name: 'Mateo Rivera',
    direction: 'missed',
    kind: 'voice',
    timestamp: at(DEC, 20, 11, 42),
    duration_s: null,
  },
  {
    id: 'call-05',
    chat_jid: '120363000000000003@g.us',
    name: 'Familia',
    direction: 'in',
    kind: 'video',
    timestamp: at(DEC, 19, 16, 0),
    duration_s: 2520,
  },
  {
    id: 'call-06',
    chat_jid: '34600000004@s.whatsapp.net',
    name: 'Valeria Gómez',
    direction: 'in',
    kind: 'voice',
    timestamp: at(DEC, 19, 10, 0),
    duration_s: 360,
  },
  {
    id: 'call-07',
    chat_jid: '34600000005@s.whatsapp.net',
    name: 'Diego Navarro',
    direction: 'out',
    kind: 'voice',
    timestamp: at(DEC, 18, 12, 0),
    duration_s: 720,
  },
];

const NOW_FIXTURE = Math.floor(Date.now() / 1000);
const statuses: WaStatusGroup[] = [
  {
    jid: '34600000001@s.whatsapp.net',
    name: 'Sofía Martínez',
    items: [
      {
        id: 'st-01',
        kind: 'image',
        text: 'Atardecer en la cala antes de cenar',
        background: null,
        timestamp: at(DEC, 20, 14, 14),
        viewed: false,
      },
      {
        id: 'st-02',
        kind: 'image',
        text: 'Cala Sa Tuna',
        background: null,
        timestamp: NOW_FIXTURE - 18 * 60,
        viewed: false,
      },
    ],
  },
  {
    jid: '34600000002@s.whatsapp.net',
    name: 'Mateo Rivera',
    items: [
      {
        id: 'st-03',
        kind: 'text',
        text: '¿Nos vemos a las 6 para el café?',
        background: '#0f7b45',
        timestamp: NOW_FIXTURE - 45 * 60,
        viewed: false,
      },
    ],
  },
  {
    jid: '34600000004@s.whatsapp.net',
    name: 'Valeria Gómez',
    items: [
      {
        id: 'st-04',
        kind: 'text',
        text: 'Buenos días desde la sierra',
        background: '#44664d',
        timestamp: at(DEC, 20, 10, 20),
        viewed: false,
      },
    ],
  },
  {
    jid: '34600000005@s.whatsapp.net',
    name: 'Diego Navarro',
    items: [
      {
        id: 'st-05',
        kind: 'text',
        text: 'Último día en la costa',
        background: '#8e3440',
        timestamp: at(DEC, 19, 21, 5),
        viewed: true,
      },
    ],
  },
];

const communities: WaCommunity[] = [
  {
    jid: '120363000000000010@g.us',
    name: 'Costa Brava 2026',
    avatar_available: false,
    member_count: 18,
    groups: [
      {
        jid: '120363000000000011@g.us',
        name: 'Avisos',
        last: last('Sofía: Confirmado el barco para mañana a las 10:30 en Begur', at(DEC, 20, 14, 10)),
        is_announcement: true,
      },
      {
        jid: '120363000000000012@g.us',
        name: 'Calas y rutas',
        last: last('Sofía: Subí las fotos de Cala Sa Tuna', at(DEC, 20, 13, 52)),
        is_announcement: false,
      },
      {
        jid: '120363000000000013@g.us',
        name: 'Cenas y reservas',
        last: last('Mateo: Mesa para 8 a las 21:00', at(DEC, 20, 12, 5)),
        is_announcement: false,
      },
      {
        jid: '120363000000000014@g.us',
        name: 'Coches y logística',
        last: last('Diego: Salimos a las 09:00 desde Barcelona', at(DEC, 19, 9, 0)),
        is_announcement: false,
      },
    ],
  },
  {
    jid: '120363000000000020@g.us',
    name: 'Diseño Producto',
    avatar_available: true,
    member_count: 9,
    groups: [
      {
        jid: '120363000000000021@g.us',
        name: 'Avisos',
        last: last('Lucía: Crítica semanal el viernes', at(DEC, 19, 17, 30)),
        is_announcement: true,
      },
      {
        jid: '120363000000000022@g.us',
        name: 'Investigación',
        last: last('Mateo: Encuestas listas para revisar', at(DEC, 19, 12, 0)),
        is_announcement: false,
      },
      {
        jid: '120363000000000023@g.us',
        name: 'Diseño visual',
        last: last('Sofía: Nuevo sistema de iconos', at(DEC, 18, 15, 10)),
        is_announcement: false,
      },
    ],
  },
  {
    jid: '120363000000000030@g.us',
    name: 'Club Running',
    avatar_available: false,
    member_count: 12,
    groups: [
      {
        jid: '120363000000000031@g.us',
        name: 'Rutas del domingo',
        last: last('Diego: Salida a las 08:00 por el parque', at(DEC, 18, 9, 0)),
        is_announcement: false,
      },
      {
        jid: '120363000000000032@g.us',
        name: 'Material',
        last: last('Valeria: Camisetas nuevas disponibles', at(DEC, 17, 18, 20)),
        is_announcement: false,
      },
    ],
  },
];

const dir = fileURLToPath(new URL('.', import.meta.url));
writeFileSync(`${dir}f5-profile.json`, JSON.stringify(profile));
writeFileSync(`${dir}f5-calls.json`, JSON.stringify(calls));
writeFileSync(`${dir}f5-statuses.json`, JSON.stringify(statuses));
writeFileSync(`${dir}f5-communities.json`, JSON.stringify(communities));
console.log(`profile=1 calls=${calls.length} statuses=${statuses.length} communities=${communities.length}`);
