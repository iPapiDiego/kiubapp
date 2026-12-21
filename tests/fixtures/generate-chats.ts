import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Chat } from '../../src/types/wa';

const TOTAL_ACTIVE = 1960;
const TOTAL_ARCHIVED = 40;
const BASE_SECONDS = Date.UTC(2026, 11, 21, 12, 0, 0) / 1000;

const FIRST = [
  'Sofía', 'Mateo', 'Valeria', 'Diego', 'Lucía', 'Carmen', 'Javier', 'Elena',
  'Pablo', 'Marta', 'Álvaro', 'Nuria', 'Iván', 'Paula', 'Hugo', 'Clara',
  'Andrés', 'Irene', 'Raúl', 'Noelia', 'Sergio', 'Alba', 'Rubén', 'Silvia',
];
const LAST = [
  'Martínez', 'Rivera', 'Gómez', 'Navarro', 'Fernández', 'López', 'García',
  'Pérez', 'Sánchez', 'Torres', 'Ramírez', 'Vargas', 'Molina', 'Castro',
  'Ortega', 'Delgado', 'Rojas', 'Herrera', 'Blanco', 'Iglesias',
];
const GROUP_ADJ = [
  'Pequeño', 'Gran', 'Nuevo', 'Viejo', 'Mejor', 'Feliz', 'Rápido', 'Lindo',
  'Fuerte', 'Tranquilo', 'Claro', 'Divino',
];
const GROUP_NOUN = [
  'Equipo', 'Club', 'Círculo', 'Rincón', 'Plan', 'Grupo', 'Taller', 'Viaje',
  'Proyecto', 'Equipo', 'Comunidad', 'Estudio',
];
const GROUP_PLACE = [
  'Costa Brava', 'Sierra', 'Valle', 'Playa', 'Montaña', 'Ciudad', 'Pueblo',
  'Isla', 'Parque', 'Río', 'Jardín', 'Puerto',
];
const PREVIEWS = [
  '¿Nos vemos a las 6 para el café?',
  'Perfecto, te paso el enlace luego',
  '¡Ya subí las fotos!',
  'Reunión de vecinos el martes',
  'Entrega final aprobada',
  'Tu pedido ha sido entregado',
  '📷 Foto',
  '🎤 Audio (0:42)',
  '📄 Documento',
  'Mañana lo hablamos con calma',
  'Avísame cuando llegues',
  'Gracias por la ayuda',
];
const STATUSES = ['pending', 'sent', 'delivered', 'read'] as const;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(20261221);
const pick = <T>(list: readonly T[]): T =>
  list[Math.floor(random() * list.length)] as T;
const chance = (probability: number): boolean => random() < probability;

let counter = 0;

function jidFor(kind: Chat['kind']): string {
  counter += 1;
  if (kind === 'group') {
    return `120363${String(counter).padStart(12, '0')}@g.us`;
  }
  return `34${String(600000000 + counter)}@s.whatsapp.net`;
}

function makeChat(overrides: Partial<Chat> & { kind: Chat['kind']; name: string }): Chat {
  const kind = overrides.kind;
  return {
    jid: overrides.jid ?? jidFor(kind),
    name: overrides.name,
    kind,
    last: overrides.last ?? null,
    unread: overrides.unread ?? 0,
    pinned: overrides.pinned ?? false,
    archived: overrides.archived ?? false,
    muted: overrides.muted ?? false,
    favorite: overrides.favorite ?? false,
  };
}

function randomPreview(): string {
  return pick(PREVIEWS);
}

function randomLast(active: boolean): Chat['last'] {
  if (chance(0.03)) return null;
  const fromMe = chance(0.45);
  const ageDays = active ? random() * 25 : 10 + random() * 300;
  const timestamp = Math.floor(BASE_SECONDS - ageDays * 86_400 - random() * 3600);
  return {
    preview: randomPreview(),
    from_me: fromMe,
    timestamp,
    status: fromMe ? pick(STATUSES) : null,
  };
}

function randomName(kind: Chat['kind']): string {
  if (kind === 'direct') return `${pick(FIRST)} ${pick(LAST)}`;
  const template = Math.floor(random() * 3);
  if (template === 0) return `${pick(GROUP_ADJ)} ${pick(GROUP_NOUN)}`;
  if (template === 1) return `${pick(GROUP_NOUN)} de ${pick(GROUP_PLACE)}`;
  return `Grupo ${pick(GROUP_NOUN)} ${1 + Math.floor(random() * 90)}`;
}

function randomChat(archived: boolean): Chat {
  const kind: Chat['kind'] = chance(archived ? 0.3 : 0.12) ? 'group' : 'direct';
  const unread = archived ? 0 : chance(0.22) ? 1 + Math.floor(random() * 15) : 0;
  return makeChat({
    kind,
    name: randomName(kind),
    last: randomLast(!archived),
    unread,
    pinned: archived ? false : chance(0.05),
    archived,
    muted: chance(archived ? 0.5 : 0.12),
    favorite: archived ? chance(0.2) : chance(0.12),
  });
}

const activeSeeds: Chat[] = [
  makeChat({
    kind: 'direct',
    name: 'Sofía Martínez',
    pinned: true,
    favorite: true,
    last: {
      preview: 'Nos vemos a las 6 para el café',
      from_me: false,
      timestamp: BASE_SECONDS - 600,
      status: null,
    },
  }),
  makeChat({
    kind: 'direct',
    name: 'Mateo Rivera',
    unread: 2,
    favorite: true,
    last: {
      preview: '¿Nos vemos a las 6 para el café?',
      from_me: false,
      timestamp: BASE_SECONDS - 2400,
      status: null,
    },
  }),
  makeChat({
    kind: 'group',
    name: 'Familia',
    unread: 2,
    last: {
      preview: 'Mamá: ¡Ya subí las fotos!',
      from_me: false,
      timestamp: BASE_SECONDS - 7200,
      status: 'read',
    },
  }),
  makeChat({
    kind: 'direct',
    name: 'Valeria Gómez',
    favorite: true,
    last: {
      preview: '🎤 Audio (0:42)',
      from_me: false,
      timestamp: BASE_SECONDS - 12000,
      status: null,
    },
  }),
  makeChat({
    kind: 'direct',
    name: 'Diego Navarro',
    last: {
      preview: 'Perfecto, te paso el enlace luego',
      from_me: true,
      timestamp: BASE_SECONDS - 86_400 - 3600,
      status: 'read',
    },
  }),
  makeChat({
    kind: 'group',
    name: 'Viaje Costa Brava',
    muted: true,
    last: {
      preview: 'Mateo: ¡Confirmado el apartamento!',
      from_me: false,
      timestamp: BASE_SECONDS - 90_000,
      status: null,
    },
  }),
];

const archivedSeeds: Chat[] = [
  makeChat({
    kind: 'group',
    name: 'Edificio Mirador',
    archived: true,
    muted: true,
    last: {
      preview: 'Reunión de vecinos el martes',
      from_me: false,
      timestamp: BASE_SECONDS - 9 * 86_400,
      status: null,
    },
  }),
  makeChat({
    kind: 'group',
    name: 'Proyecto Q4',
    archived: true,
    last: {
      preview: 'Entrega final aprobada',
      from_me: true,
      timestamp: BASE_SECONDS - 17 * 86_400,
      status: 'delivered',
    },
  }),
  makeChat({
    kind: 'direct',
    name: 'Envíos Paquetería',
    archived: true,
    muted: true,
    last: {
      preview: 'Tu pedido ha sido entregado',
      from_me: false,
      timestamp: BASE_SECONDS - 23 * 86_400,
      status: null,
    },
  }),
];

const chats: Chat[] = [...activeSeeds, ...archivedSeeds];
while (chats.filter((chat) => !chat.archived).length < TOTAL_ACTIVE) {
  chats.push(randomChat(false));
}
while (chats.filter((chat) => chat.archived).length < TOTAL_ARCHIVED) {
  chats.push(randomChat(true));
}

const output = `[\n${chats.map((chat) => JSON.stringify(chat)).join(',\n')}\n]\n`;
writeFileSync(fileURLToPath(new URL('./chats.json', import.meta.url)), output);
console.log(`fixtures: ${chats.length} chats (${TOTAL_ARCHIVED} archivados)`);
