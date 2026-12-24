import type { Chat, Message, PinnedMessage, TypingPerson } from '../types/wa';
import { isReadOnlyKind } from './conversation-logic';
import { DEMO_GROUP_JID, DEMO_GROUP_TYPING, demoGroupMessages } from './demo-group';

export interface DemoConversation {
  messages: Message[];
  pinned: PinnedMessage | null;
  presence: { typing: boolean; typing_by?: TypingPerson[]; online: boolean | null };
  nextBefore: string | null;
}

const PINNED = 'Apartamento confirmado para el 15 de julio en la cala';

function todayAt(hours: number, minutes: number): number {
  const now = new Date();
  return Math.floor(
    new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes).getTime() / 1000,
  );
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
  if (chat.jid === DEMO_GROUP_JID) {
    return {
      messages: demoGroupMessages(),
      pinned: null,
      presence: { typing: true, typing_by: DEMO_GROUP_TYPING, online: null },
      nextBefore: null,
    };
  }
  const peer = chat.kind === 'group' ? 'Sofía' : chat.name;
  const mine = 'Tú';
  const messages: Message[] = [
    baseMessage({
      id: 'demo-1',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 26),
      text: '¡Sí! Acabo de llegar, el agua está cristalina e increíble hoy.',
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
      id: 'demo-link',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 29),
      text: 'La guía de la cala: https://example.com/guia-de-la-cala',
      link: {
        url: 'https://example.com/guia-de-la-cala', domain: 'example.com',
        title: 'Guía de la cala: cómo llegar y dónde aparcar',
        description: 'Horarios, mareas y los mejores rincones para nadar sin aglomeraciones.',
        has_thumb: true,
      },
    }),
    baseMessage({
      id: 'demo-3',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 30),
      kind: 'image',
      media: {
        mime: 'image/svg+xml', size: 148_000, duration_s: 0, file_name: 'cala.svg',
        has_thumb: true, width: 600, height: 840,
      },
    }),
    baseMessage({
      id: 'demo-3b',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 30),
      kind: 'image',
      caption: 'Mira estas fotos de la cala y del desayuno de esta mañana.',
      media: {
        mime: 'image/svg+xml', size: 132_000, duration_s: 0, file_name: 'desayuno.svg',
        has_thumb: true, width: 1100, height: 720,
      },
      reactions: [{ emoji: '❤️', count: 2, from_me: false }],
    }),
    baseMessage({
      id: 'demo-4',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 31),
      kind: 'voice',
      media: { mime: 'audio/ogg', size: 42_000, duration_s: 24, file_name: '', has_thumb: false,
        waveform: [8,22,41,63,55,34,18,12,30,58,82,96,71,49,27,15,9,24,46,68,77,60,39,21,14,33,57,74,88,66,43,25,11,19,36,52,47,31,16,7] },
    }),
    baseMessage({
      id: 'demo-4b',
      chat_jid: chat.jid,
      sender_name: peer,
      timestamp: todayAt(14, 31),
      kind: 'image',
      media: {
        mime: 'image/svg+xml', size: 128_000, duration_s: 0, file_name: 'cala-vertical.svg',
        has_thumb: true, width: 720, height: 960,
      },
    }),
    baseMessage({
      id: 'demo-5',
      chat_jid: chat.jid,
      sender_name: mine,
      from_me: true,
      timestamp: todayAt(14, 32),
      text: '¡Brutales! Guardamos ese sitio para el finde que viene.',
      quoted: {
        id: 'demo-4b',
        sender_name: peer,
        preview: '📷 Foto',
        kind: 'image',
        has_thumb: true,
        available: true,
      },
      status: 'read',
    }),
  ];
  return {
    messages,
    pinned: { id: 'demo-pinned', preview: PINNED },
    presence: isReadOnlyKind(chat.kind)
      ? { typing: false, online: null }
      : {
          typing: chat.kind !== 'group',
          online: chat.kind === 'direct' ? true : null,
        },
    nextBefore: null,
  };
}
