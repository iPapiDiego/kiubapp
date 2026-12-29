import type { IconName } from '../lib/icons';
import type { Message } from '../types/wa';
import { canDeleteForMe } from './action-rules';
import { copyTextFor } from './conversation-media';
import { isMessageActionable } from './conversation-reactions';
import type { Box } from './floating-placement';

export type MenuAnchor =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'rect'; rect: Box };

export type MessageMenuGroup = 'reply' | 'organize' | 'save';

export type MessageMenuActionId = 'view' | 'reply' | 'react' | 'star' | 'copy' | 'save';

export interface MessageMenuAction {
  id: MessageMenuActionId;
  group: MessageMenuGroup;
  label: string;
  icon: IconName;
}

export interface MessageMenuEnv {
  readOnly: boolean;
  copyable: boolean;
  hasMedia: boolean;
}

/** Lista tipada de acciones: añadir una entrada nueva basta para que aparezca agrupada. */
export interface MessageMenuDefinition {
  id: MessageMenuActionId;
  group: MessageMenuGroup;
  label: (message: Message, env: MessageMenuEnv) => string;
  icon: (message: Message) => IconName;
  available: (message: Message, env: MessageMenuEnv) => boolean;
}

export const MESSAGE_MENU_DEFINITIONS: readonly MessageMenuDefinition[] = [
  {
    id: 'view',
    group: 'reply',
    label: () => 'Ver',
    icon: (message) => (message.kind === 'video' ? 'play_circle' : 'image'),
    available: (message) => (message.kind === 'image' || message.kind === 'video')
      && message.media !== null && isMessageActionable(message),
  },
  {
    id: 'reply',
    group: 'reply',
    label: () => 'Responder',
    icon: () => 'reply',
    available: (message, env) => !env.readOnly && isMessageActionable(message),
  },
  {
    id: 'react',
    group: 'reply',
    label: () => 'Reaccionar',
    icon: () => 'sentiment_satisfied',
    available: (message, env) => !env.readOnly && isMessageActionable(message),
  },
  {
    id: 'star',
    group: 'organize',
    label: (message) => (message.starred ? 'Quitar de destacados' : 'Destacar'),
    icon: (message) => (message.starred ? 'star_fill' : 'star'),
    available: (message, env) => !env.readOnly && isMessageActionable(message),
  },
  {
    id: 'copy',
    group: 'organize',
    label: () => 'Copiar texto',
    icon: () => 'content_copy',
    available: (_message, env) => env.copyable,
  },
  {
    id: 'save',
    group: 'save',
    label: () => 'Guardar como',
    icon: () => 'download',
    available: (message, env) => env.hasMedia && isMessageActionable(message),
  },
];

const GROUP_ORDER: readonly MessageMenuGroup[] = ['reply', 'organize', 'save'];

/** Acciones aplicables al mensaje; las que no aplican se omiten, nunca se deshabilitan. */
export function messageMenuActions(
  message: Message,
  context: { readOnly: boolean },
): MessageMenuAction[] {
  const env: MessageMenuEnv = {
    readOnly: context.readOnly,
    copyable: copyTextFor(message).length > 0,
    hasMedia: message.media !== null,
  };
  return MESSAGE_MENU_DEFINITIONS
    .filter((definition) => definition.available(message, env))
    .map((definition) => ({
      id: definition.id,
      group: definition.group,
      label: definition.label(message, env),
      icon: definition.icon(message),
    }));
}

export interface MessageActionBarState {
  reply: boolean;
  react: boolean;
  menu: boolean;
}

/** Botones visibles en la cápsula: solo lectura deja únicamente «…» si hay acciones. */
export function messageActionBar(
  message: Message,
  context: { readOnly: boolean },
): MessageActionBarState {
  const interactive = !context.readOnly && isMessageActionable(message);
  // La espera solo conserva «Eliminar…» (para mí), que vive en el menú ampliado.
  const deleteOnly = !context.readOnly && message.kind === 'waiting' && canDeleteForMe(message);
  return {
    reply: interactive,
    react: interactive,
    menu: deleteOnly || messageMenuActions(message, context).length > 0,
  };
}

export interface MessageMenuGroupEntries {
  group: MessageMenuGroup;
  actions: MessageMenuAction[];
}

/** Agrupa las acciones conservando el orden y sin grupos vacíos (para los separadores). */
export function groupMessageMenuActions(
  actions: readonly MessageMenuAction[],
): MessageMenuGroupEntries[] {
  const groups: MessageMenuGroupEntries[] = [];
  for (const group of GROUP_ORDER) {
    const list = actions.filter((action) => action.group === group);
    if (list.length > 0) groups.push({ group, actions: list });
  }
  return groups;
}
