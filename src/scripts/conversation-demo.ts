import type { Chat, Message } from '../types/wa';
import { isReadOnlyKind } from './conversation-logic';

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
export function demoConversation(chat: { jid: string; name: string; kind: Chat['kind'] }): DemoConversation {
  const peer = chat.kind === 'group' ? 'Sofía' : chat.name;
  const mine = 'Tú';
  const messages: Message[] = [
    baseMessage({
      id: 'demo-old-0a',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: yesterdayAt(21, 10),
      kind: 'video',
      media: { mime: 'video/mp4', size: 2_400_000, duration_s: 18, file_name: 'cala.mp4', has_thumb: true },
    }),
    baseMessage({
      id: 'demo-old-0b',
      chat_jid: chat.jid,
      sender_name: mine,
      from_me: true,
      timestamp: yesterdayAt(21, 11),
      kind: 'document',
      media: { mime: 'application/pdf', size: 248_000, duration_s: 0, file_name: 'itinerario.pdf', has_thumb: false },
      status: 'delivered',
    }),
    baseMessage({
      id: 'demo-old-0c',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: yesterdayAt(21, 12),
      kind: 'sticker',
      media: { mime: 'image/svg+xml', size: 18_000, duration_s: 0, file_name: 'sticker.svg', has_thumb: true },
    }),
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
      media: { mime: 'image/svg+xml', size: 148_000, duration_s: 0, file_name: 'cala.svg', has_thumb: true },
    }),
    baseMessage({
      id: 'demo-3b',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 30),
      kind: 'image',
      caption: 'Mira estas fotos de la cala y del desayuno de esta mañana.',
      media: { mime: 'image/svg+xml', size: 132_000, duration_s: 0, file_name: 'desayuno.svg', has_thumb: true },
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
    presence: isReadOnlyKind(chat.kind)
      ? { typing: false, online: null }
      : {
          typing: chat.kind !== 'group',
          online: chat.kind === 'direct' ? true : null,
        },
    nextBefore: null,
  };
}
