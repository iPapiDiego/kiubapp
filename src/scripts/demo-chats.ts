import type { Chat, TypingPerson } from '../types/wa';
import { DEMO_GROUP_JID, DEMO_GROUP_TYPING } from './demo-group';

function todayAt(hours: number, minutes: number): number {
  const now = new Date();
  return Math.floor(
    new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes).getTime() / 1000,
  );
}

function yesterdayAt(hours: number, minutes: number): number {
  return todayAt(hours, minutes) - 86_400;
}

function monthDay(month: number, day: number, hours: number, minutes: number): number {
  const now = new Date();
  return Math.floor(
    new Date(now.getFullYear(), month, day, hours, minutes).getTime() / 1000,
  );
}

const ACTIVE: Chat[] = [
  {
    jid: '34600000001@s.whatsapp.net',
    name: 'Sofía Martínez',
    kind: 'direct',
    last: {
      preview: '¡Brutales! Guardamos ese sitio para el finde que viene.',
      from_me: true,
      timestamp: todayAt(14, 32),
      status: 'read',
      kind: 'text',
    },
    unread: 0,
    pinned: true,
    archived: false,
    muted: false,
    favorite: true,
  },
  {
    jid: '34600000002@s.whatsapp.net',
    name: 'Mateo Rivera',
    kind: 'direct',
    last: {
      preview: '¿Nos vemos a las 6 para el café?',
      from_me: false,
      timestamp: todayAt(13, 45),
      status: null,
      kind: 'text',
    },
    unread: 2,
    pinned: false,
    archived: false,
    muted: false,
    favorite: true,
  },
  {
    jid: '120363000000000003@g.us',
    name: 'Familia',
    kind: 'group',
    last: {
      preview: '¡Ya subí las fotos!',
      from_me: false,
      timestamp: todayAt(12, 18),
      status: null,
      kind: 'text',
      sender_name: 'Mamá',
    },
    unread: 2,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  },
  {
    jid: '34600000004@s.whatsapp.net',
    name: 'Valeria Gómez',
    kind: 'direct',
    last: {
      preview: 'Nota de voz',
      from_me: false,
      timestamp: todayAt(11, 4),
      status: null,
      kind: 'voice',
      duration_s: 42,
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: true,
  },
  {
    jid: '34600000005@s.whatsapp.net',
    name: 'Diego Navarro',
    kind: 'direct',
    last: {
      preview: 'Perfecto, te paso el enlace luego',
      from_me: true,
      timestamp: yesterdayAt(21, 15),
      status: 'read',
      kind: 'text',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  },
  {
    jid: '120363000000000006@g.us',
    name: 'Viaje Costa Brava',
    kind: 'group',
    last: {
      preview: '¡Confirmado el apartamento!',
      from_me: false,
      timestamp: yesterdayAt(20, 30),
      status: null,
      kind: 'text',
      sender_name: 'Mateo',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: true,
    favorite: false,
  },
];

const ARCHIVED: Chat[] = [
  {
    jid: '120363000000000007@g.us',
    name: 'Edificio Mirador',
    kind: 'group',
    last: {
      preview: 'Reunión de vecinos el martes',
      from_me: false,
      timestamp: monthDay(11, 12, 18, 40),
      status: null,
      kind: 'text',
      sender_name: 'Administración',
    },
    unread: 0,
    pinned: false,
    archived: true,
    muted: true,
    favorite: false,
  },
  {
    jid: '120363000000000008@g.us',
    name: 'Proyecto Q4',
    kind: 'group',
    last: {
      preview: 'Entrega final aprobada',
      from_me: true,
      timestamp: monthDay(11, 4, 10, 15),
      status: 'delivered',
      kind: 'text',
    },
    unread: 0,
    pinned: false,
    archived: true,
    muted: false,
    favorite: false,
  },
  {
    jid: '34600000009@s.whatsapp.net',
    name: 'Envíos Paquetería',
    kind: 'direct',
    last: {
      preview: 'Tu pedido ha sido entregado',
      from_me: false,
      timestamp: monthDay(10, 28, 9, 30),
      status: null,
      kind: 'text',
    },
    unread: 0,
    pinned: false,
    archived: true,
    muted: true,
    favorite: false,
  },
];

/** Chats inventados del modo demo con la misma primera pantalla que el mockup. */
export function demoChatsFor(archived: boolean): Chat[] {
  return archived ? ARCHIVED.map((chat) => ({ ...chat })) : ACTIVE.map((chat) => ({ ...chat }));
}

/** Canales de ejemplo para la sección Canales (sin foto: iniciales). */
const DEMO_CHANNELS: Chat[] = [
  {
    jid: '120363000000000101@newsletter',
    name: 'UFC',
    kind: 'channel',
    last: {
      preview: 'Dana White confirma la cartelera del próximo PPV',
      from_me: false,
      timestamp: todayAt(13, 10),
      status: null,
      kind: 'text',
    },
    unread: 3,
    pinned: false,
    archived: false,
    muted: false,
    favorite: true,
  },
  {
    jid: '120363000000000102@newsletter',
    name: 'CNN en Español',
    kind: 'channel',
    last: {
      preview: 'Última hora: acuerdo en la cumbre climática',
      from_me: false,
      timestamp: todayAt(11, 45),
      status: null,
      kind: 'text',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  },
  {
    jid: '120363000000000103@newsletter',
    name: 'Diario Tecnología',
    kind: 'channel',
    last: {
      preview: 'Novedades del próximo sistema operativo',
      from_me: false,
      timestamp: yesterdayAt(19, 20),
      status: null,
      kind: 'text',
    },
    unread: 2,
    pinned: false,
    archived: false,
    muted: true,
    favorite: false,
  },
];

/** Comunidades y grupos de ejemplo, con los mismos JID que el fixture de Comunidades. */
const DEMO_COMMUNITY_CHATS: Chat[] = [
  {
    jid: '120363000000000010@g.us',
    name: 'Costa Brava 2026',
    kind: 'group',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    is_community: true,
  },
  {
    jid: '120363000000000011@g.us',
    name: 'Avisos',
    kind: 'group',
    last: {
      preview: 'Sofía: Confirmado el barco para mañana a las 10:30 en Begur',
      from_me: false,
      timestamp: todayAt(14, 10),
      status: null,
      kind: 'text',
      sender_name: 'Sofía',
    },
    unread: 2,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000010@g.us',
    is_announcement: true,
  },
  {
    jid: '120363000000000012@g.us',
    name: 'Calas y rutas',
    kind: 'group',
    last: {
      preview: 'Sofía: Subí las fotos de Cala Sa Tuna',
      from_me: false,
      timestamp: todayAt(13, 52),
      status: null,
      kind: 'text',
      sender_name: 'Sofía',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000010@g.us',
  },
  {
    jid: '120363000000000013@g.us',
    name: 'Cenas y reservas',
    kind: 'group',
    last: {
      preview: 'Mateo: Mesa para 8 a las 21:00',
      from_me: false,
      timestamp: todayAt(12, 5),
      status: null,
      kind: 'text',
      sender_name: 'Mateo',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000010@g.us',
  },
  {
    jid: '120363000000000014@g.us',
    name: 'Coches y logística',
    kind: 'group',
    last: {
      preview: 'Álex: Salimos a las 09:00 desde Barcelona',
      from_me: false,
      timestamp: yesterdayAt(9, 0),
      status: null,
      kind: 'text',
      sender_name: 'Álex',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000010@g.us',
  },
  {
    jid: '120363000000000020@g.us',
    name: 'Diseño Producto',
    kind: 'group',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    is_community: true,
  },
  {
    jid: '120363000000000021@g.us',
    name: 'Avisos',
    kind: 'group',
    last: {
      preview: 'Lucía: Crítica semanal el viernes',
      from_me: false,
      timestamp: todayAt(11, 30),
      status: null,
      kind: 'text',
      sender_name: 'Lucía',
    },
    unread: 1,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000020@g.us',
    is_announcement: true,
  },
  {
    jid: '120363000000000022@g.us',
    name: 'Investigación',
    kind: 'group',
    last: {
      preview: 'Mateo: Encuestas listas para revisar',
      from_me: false,
      timestamp: yesterdayAt(16, 40),
      status: null,
      kind: 'text',
      sender_name: 'Mateo',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000020@g.us',
  },
  {
    jid: '120363000000000023@g.us',
    name: 'Diseño visual',
    kind: 'group',
    last: {
      preview: 'Sofía: Nuevo sistema de iconos',
      from_me: false,
      timestamp: yesterdayAt(10, 15),
      status: null,
      kind: 'text',
      sender_name: 'Sofía',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000020@g.us',
  },
  {
    jid: '120363000000000030@g.us',
    name: 'Club Running',
    kind: 'group',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    is_community: true,
  },
  {
    jid: '120363000000000031@g.us',
    name: 'Rutas del domingo',
    kind: 'group',
    last: {
      preview: 'Álex: Salida a las 08:00 por el parque',
      from_me: false,
      timestamp: yesterdayAt(8, 0),
      status: null,
      kind: 'text',
      sender_name: 'Álex',
    },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    community_jid: '120363000000000030@g.us',
  },
  {
    jid: '120363000000000032@g.us',
    name: 'Material',
    kind: 'group',
    last: {
      preview: 'Valeria: Camisetas nuevas disponibles',
      from_me: false,
      timestamp: monthDay(11, 15, 10, 0),
      status: null,
      kind: 'text',
      sender_name: 'Valeria',
    },
    unread: 1,
    pinned: false,
    archived: false,
    muted: true,
    favorite: false,
    community_jid: '120363000000000030@g.us',
  },
];

export function demoChannelsFor(): Chat[] {
  return DEMO_CHANNELS.map((chat) => ({ ...chat }));
}

export function demoCommunityChatsFor(): Chat[] {
  return DEMO_COMMUNITY_CHATS.map((chat) => ({ ...chat }));
}

/** Presencia inicial del modo demo: Sofía escribe; Sofía y Valeria están en línea. */
export const DEMO_PRESENCE: Record<string, { typing: boolean; typing_by?: TypingPerson[]; online: boolean | null }> = {
  [DEMO_GROUP_JID]: { typing: true, typing_by: DEMO_GROUP_TYPING, online: null },
  '34600000001@s.whatsapp.net': { typing: true, online: true },
  '34600000004@s.whatsapp.net': { typing: false, online: true },
};
