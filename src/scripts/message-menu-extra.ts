import type { AppPlatform } from '../types';
import type { Message } from '../types/wa';
import { isMessageActionable } from './conversation-reactions';
import { canDeleteForMe, canEdit, canPinMessage, canShowInfo } from './action-rules';
import { canForward } from './forward-logic';
import {
  groupMessageMenuActions, messageMenuActions,
  type MessageMenuAction, type MessageMenuGroupEntries,
} from './message-menu';

export type ExtraActionId = 'reply-private' | 'message-person' | 'forward' | 'select' | 'copy-image' | 'share'
  | 'edit' | 'pin' | 'unpin' | 'info' | 'delete';
export type AnyMenuAction = Omit<MessageMenuAction, 'id'>
  & { id: MessageMenuAction['id'] | ExtraActionId; disabled?: boolean };

export interface ExtraMenuContext {
  readOnly: boolean;
  platform: AppPlatform;
  /** Con ella se ofrecen editar, fijar, información y eliminar. */
  chat?: {
    canPin: boolean;
    /** El menú se abrió sin saber el permiso: fijar guarda su sitio para no mover nada. */
    pinReserved?: boolean;
    pinnedId: string | null;
    now: number;
  };
}

/** Autor de un mensaje ajeno de grupo, o vacío si no hay a quién escribir. */
function groupAuthor(message: Message): string {
  if (message.from_me || !message.chat_jid.endsWith('@g.us')) return '';
  return /@(s\.whatsapp\.net|lid)$/.test(message.sender_jid) ? message.sender_jid : '';
}

interface Extra extends Omit<AnyMenuAction, 'id'> {
  id: ExtraActionId;
  /** Acción tras la que se coloca; `null` abre el grupo. */
  after: AnyMenuAction['id'][];
  available: (message: Message, context: ExtraMenuContext) => boolean;
}

const sent = (message: Message): boolean => message.status !== 'pending' && message.status !== 'failed';
const file = (message: Message): boolean => message.media !== null && !message.view_once && sent(message)
  && isMessageActionable(message);

const EXTRAS: readonly Extra[] = [
  {
    id: 'reply-private', group: 'reply', label: 'Responder en privado', icon: 'reply', after: ['react', 'view'],
    available: (message) => Boolean(groupAuthor(message)) && isMessageActionable(message) && !message.view_once,
  },
  {
    id: 'message-person', group: 'reply', label: 'Enviar mensaje a esta persona', icon: 'chat',
    after: ['reply-private', 'react', 'view'],
    available: (message) => Boolean(groupAuthor(message))
      && message.kind !== 'waiting' && message.kind !== 'system',
  },
  {
    id: 'forward', group: 'organize', label: 'Reenviar', icon: 'forward', after: [],
    available: (message) => canForward(message),
  },
  {
    id: 'select', group: 'organize', label: 'Seleccionar', icon: 'check_box', after: ['forward'],
    available: (message) => message.kind !== 'deleted'
      && message.kind !== 'waiting' && message.kind !== 'system',
  },
  {
    id: 'copy-image', group: 'organize', label: 'Copiar imagen', icon: 'image', after: ['copy', 'star', 'select'],
    available: (message) => message.kind === 'image' && file(message),
  },
  {
    id: 'share', group: 'save', label: 'Compartir…', icon: 'share', after: ['save'],
    available: (message, context) => context.platform === 'macos' && file(message),
  },
  {
    id: 'edit', group: 'reply', label: 'Editar', icon: 'edit', after: ['react', 'reply'],
    available: (message, { chat, readOnly }) => !!chat && !readOnly && canEdit(message, chat.now),
  },
  {
    id: 'pin', group: 'organize', label: 'Fijar', icon: 'push_pin', after: ['star', 'select'],
    available: (message, { chat, readOnly }) => !!chat && !readOnly && (chat.canPin || !!chat.pinReserved)
      && chat.pinnedId !== message.id && canPinMessage(message),
  },
  {
    id: 'unpin', group: 'organize', label: 'Quitar fijado', icon: 'push_pin', after: ['star', 'select'],
    available: (message, { chat, readOnly }) => !!chat && !readOnly && (chat.canPin || !!chat.pinReserved)
      && chat.pinnedId === message.id && message.kind !== 'waiting' && message.kind !== 'system',
  },
  {
    id: 'info', group: 'save', label: 'Info. del mensaje', icon: 'info', after: ['share', 'save'],
    available: (message, { chat, readOnly }) => !!chat && !readOnly && canShowInfo(message),
  },
  {
    id: 'delete', group: 'save', label: 'Eliminar…', icon: 'delete', after: ['info', 'share', 'save'],
    available: (message, { chat, readOnly }) => !!chat && !readOnly && canDeleteForMe(message),
  },
];

const ORDER = ['reply', 'organize', 'save'] as const;

/** Las acciones de siempre más las de reenviar, seleccionar, copiar, compartir y privado. */
export function extendedMenuGroups(
  message: Message,
  context: ExtraMenuContext,
): { group: MessageMenuGroupEntries['group']; actions: AnyMenuAction[] }[] {
  if (message.kind === 'system') return [];
  const base: AnyMenuAction[] = groupMessageMenuActions(messageMenuActions(message, context))
    .flatMap((entry) => entry.actions);
  for (const extra of EXTRAS) {
    if (!extra.available(message, context)) continue;
    const { after, available: _available, ...action } = extra;
    if ((action.id === 'pin' || action.id === 'unpin') && !context.chat?.canPin) Object.assign(action, { disabled: true });
    const anchor = after.map((id) => base.findIndex((item) => item.id === id)).find((index) => index >= 0);
    if (anchor !== undefined) base.splice(anchor + 1, 0, action);
    else if (action.id === 'info' || action.id === 'delete') base.push(action);
    else base.splice(Math.max(0, base.findIndex((item) => item.group === action.group)), 0, action);
  }
  return ORDER
    .map((group) => ({ group, actions: base.filter((action) => action.group === group) }))
    .filter((entry) => entry.actions.length > 0);
}
