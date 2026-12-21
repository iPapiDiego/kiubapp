import type { Message } from '../types/wa';

export interface DemoConversation {
  messages: Message[];
  pinned: string | null;
  presence: { typing: boolean; online: boolean | null };
  nextBefore: string | null;
}

const PINNED = 'Apartamento confirmado para el 15 de julio en la cala';

function todayAt(hours: number, minutes: number): number {
  const now = new Date();
  return Math.floor(
    new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes).getTime() / 1000,
  );
}

function yesterdayAt(hours: number, minutes: number): number {
  return todayAt(hours, minutes) - 86_400;
}

function baseMessage(overrides: Partial<Message> & { id: string; timestamp: number }): Message {
  return {
    chat_jid: 'demo@s.whatsapp.net',
    sender_jid: 'demo-peer@s.whatsapp.net',
    sender_name: 'Sofía Martínez',
    from_me: false,
    kind: 'text',
    text: null,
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

/** Conversación inventada como la del mockup para el modo demo fuera de Tauri. */
export function demoConversation(chat: { jid: string; name: string; kind: 'direct' | 'group' }): DemoConversation {
  const peer = chat.kind === 'direct' ? chat.name : 'Sofía';
  const mine = 'Tú';
  const messages: Message[] = [
    baseMessage({
      id: 'demo-old-1',
      chat_jid: chat.jid,
      sender_name: mine,
      from_me: true,
      timestamp: yesterdayAt(21, 15),
      text: '¿Llegaste bien a la cala?',
      status: 'read',
    }),
    baseMessage({
      id: 'demo-old-2',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: yesterdayAt(21, 16),
      text: '¡Sí! Acabo de llegar, *el agua está cristalina* e increíble hoy.',
      quoted: { id: 'demo-old-1', sender_name: mine, preview: '¿Llegaste bien a la cala?' },
    }),
    baseMessage({
      id: 'demo-1',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 26),
      text: '¡Qué envidia! Mándame alguna foto cuando puedas.',
      quoted: { id: 'demo-old-1', sender_name: mine, preview: '¿Llegaste bien a la cala?' },
    }),
    baseMessage({
      id: 'demo-2',
      chat_jid: chat.jid,
      sender_name: mine,
      from_me: true,
      timestamp: todayAt(14, 28),
      text: '¡Qué envidia! Mándame alguna foto cuando puedas.',
      status: 'read',
    }),
    baseMessage({
      id: 'demo-3',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 30),
      kind: 'image',
      caption: 'Mira estas fotos de la cala y del desayuno de esta mañana.',
      media: { mime: 'image/jpeg', size: 148_000, duration_s: 0, file_name: 'cala.jpg', has_thumb: true },
      reactions: [{ emoji: '❤️', count: 2, from_me: false }],
    }),
    baseMessage({
      id: 'demo-4',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 31),
      kind: 'voice',
      media: { mime: 'audio/ogg', size: 42_000, duration_s: 24, file_name: '', has_thumb: false },
    }),
    baseMessage({
      id: 'demo-5',
      chat_jid: chat.jid,
      sender_name: mine,
      from_me: true,
      timestamp: todayAt(14, 32),
      text: '¡Brutales! Guardamos ese sitio para el finde que viene.',
      status: 'read',
    }),
  ];
  return {
    messages,
    pinned: PINNED,
    presence: { typing: chat.kind === 'direct', online: true },
    nextBefore: null,
  };
}
