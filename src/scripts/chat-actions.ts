import type { Chat, ChatActionKind } from '../types/wa';
import { chatSection, sortChats } from './chats-logic';
import type { ContextMenuItem } from './context-menu';

/** Duraciones de silencio del submenú; null = siempre. */
export const MUTE_OPTIONS: readonly { id: string; label: string; seconds: number | null }[] = [
  { id: 'mute-8h', label: '8 horas', seconds: 8 * 3600 },
  { id: 'mute-1w', label: '1 semana', seconds: 7 * 24 * 3600 },
  { id: 'mute-always', label: 'Siempre', seconds: null },
];

export interface ChatMenuHandlers {
  online: boolean;
  onopen: () => void;
  oninfo: () => void;
  /** Solo cuando el chat tiene algún estado disponible. */
  onstatus?: () => void;
  /** Solo cuando el menú se abrió sobre la foto de perfil. */
  onphoto?: () => void;
  /** Abrir el chat en el segundo panel, a la derecha. */
  onopenbeside?: () => void;
  onaction: (action: ChatActionKind, durationS: number | null) => void;
}

/** Entradas del menú de un chat; canales y difusión solo ofrecen lo que admiten. */
export function chatMenuItems(chat: Chat, handlers: ChatMenuHandlers): ContextMenuItem[] {
  const { online, onaction } = handlers;
  const full = chat.kind === 'direct' || chat.kind === 'group';
  const action = (
    id: ChatActionKind,
    label: string,
    icon: ContextMenuItem['icon'],
  ): ContextMenuItem => ({ id, label, icon, disabled: !online, onselect: () => onaction(id, null) });
  const items: ContextMenuItem[] = [
    { id: 'open', label: 'Abrir', icon: 'chat', onselect: handlers.onopen },
  ];
  if (handlers.onopenbeside) {
    items.push({
      id: 'open-beside', label: 'Abrir al lado', icon: 'chat', onselect: handlers.onopenbeside,
    });
  }
  // El backend solo admite chat_action en directos y grupos.
  if (full) {
    items.push(
      chat.unread > 0
        ? action('mark_read', 'Marcar como leído', 'done_all')
        : action('mark_unread', 'Marcar como no leído', 'chat_bubble_fill'),
      chat.pinned ? action('unpin', 'Desfijar', 'push_pin') : action('pin', 'Fijar', 'push_pin'),
    );
  }
  if (full) {
    items.push(chat.muted
      ? action('unmute', 'Activar sonido', 'volume_up')
      : {
          id: 'mute',
          label: 'Silenciar',
          icon: 'volume_off',
          disabled: !online,
          children: MUTE_OPTIONS.map((option) => ({
            id: option.id,
            label: option.label,
            onselect: () => onaction('mute', option.seconds),
          })),
        });
  }
  if (full) {
    items.push(chat.archived
      ? action('unarchive', 'Desarchivar', 'unarchive')
      : action('archive', 'Archivar', 'archive'));
  }
  items.push({ id: 'info', label: 'Ver información', icon: 'info', onselect: handlers.oninfo });
  if (handlers.onstatus) {
    items.unshift({ id: 'status', label: 'Ver estado', icon: 'donut_large', onselect: handlers.onstatus });
  }
  if (handlers.onphoto) {
    items.unshift({ id: 'photo', label: 'Ver foto', icon: 'photo_library', onselect: handlers.onphoto });
  }
  return items;
}

/** Cambio local que se muestra antes de que WhatsApp confirme. */
export function chatActionPatch(chat: Chat, action: ChatActionKind): Partial<Chat> {
  switch (action) {
    case 'mute': return { muted: true };
    case 'unmute': return { muted: false };
    case 'pin': return { pinned: true };
    case 'unpin': return { pinned: false };
    case 'archive': return { archived: true, pinned: false };
    case 'unarchive': return { archived: false };
    case 'mark_read': return { unread: 0 };
    case 'mark_unread': return { unread: Math.max(1, chat.unread) };
  }
}

export interface ChatActionRequest {
  jid: string;
  action: ChatActionKind;
  durationS: number | null;
  /** Devuelve el objeto vigente del chat en el estado local. */
  find: (jid: string) => Chat | null;
  /** Null en modo demo: el cambio queda solo en local. */
  send: ((jid: string, action: ChatActionKind, durationS: number | null) => Promise<unknown>) | null;
}

/**
 * Aplica la acción al momento y la deshace si falla. No deshace si mientras tanto
 * llegó una versión nueva del chat: esa ya refleja el estado real.
 */
export async function runChatAction(request: ChatActionRequest): Promise<boolean> {
  const { jid, action, find } = request;
  const chat = find(jid);
  if (!chat) return false;
  const patch = chatActionPatch(chat, action);
  const previous = Object.fromEntries(
    Object.keys(patch).map((key) => [key, chat[key as keyof Chat]]),
  ) as Partial<Chat>;
  Object.assign(chat, patch);
  if (!request.send) return true;
  try {
    await request.send(jid, action, action === 'mute' ? request.durationS : null);
    return true;
  } catch {
    if (find(jid) === chat) Object.assign(chat, previous);
    return false;
  }
}

/** Reparte según `archived`, que cambia en local antes de que el chat cambie de cubeta. */
export function splitArchived(
  active: readonly Chat[],
  archived: readonly Chat[],
): { active: Chat[]; archived: Chat[] } {
  const all = [...active, ...archived];
  return {
    active: all.filter((chat) => !chat.archived && chatSection(chat) === 'chats'),
    archived: sortChats(all.filter((chat) => chat.archived)),
  };
}
