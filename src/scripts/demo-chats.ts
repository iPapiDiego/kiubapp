import type { Chat } from '../types/wa';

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

/** Presencia inicial del modo demo: Sofía escribe; Sofía y Valeria están en línea. */
export const DEMO_PRESENCE: Record<string, { typing: boolean; online: boolean | null }> = {
  '34600000001@s.whatsapp.net': { typing: true, online: true },
  '34600000004@s.whatsapp.net': { typing: false, online: true },
};
