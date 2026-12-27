import type { AppPlatform } from '../types';
import type { Chat } from '../types/wa';
import { detectPlatform } from '../lib/platform';
import { openBeside, type ChatSelection } from './conversation-bus';
import { SPLIT_ENABLED } from './split-flags';

/** Selección del bus a partir de un chat de lista o de la paleta. */
export function chatSelection(chat: Pick<Chat, 'jid' | 'name' | 'kind' | 'archived'>): ChatSelection {
  return { jid: chat.jid, name: chat.name, kind: chat.kind, archived: chat.archived };
}

function paidModifier(
  event: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean } | undefined,
  platform: AppPlatform,
): boolean {
  if (!event || event.altKey || event.shiftKey) return false;
  return platform === 'macos'
    ? event.metaKey === true && !event.ctrlKey
    : event.ctrlKey === true && !event.metaKey;
}

/** Cmd/Ctrl+clic sobre una fila abre ese chat a la derecha; sin interruptor no hace nada. */
export function openBesideFromRowClick(
  event: { button?: number; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean;
    preventDefault?: () => void; stopPropagation?: () => void } | undefined,
  chat: Pick<Chat, 'jid' | 'name' | 'kind' | 'archived'>,
): boolean {
  if (!SPLIT_ENABLED || !event || (event.button ?? 0) !== 0) return false;
  if (!paidModifier(event, detectPlatform())) return false;
  event.preventDefault?.();
  event.stopPropagation?.();
  openBeside(chatSelection(chat));
  return true;
}

/** Cmd/Ctrl+Intro sobre un chat de la paleta lo abre a la derecha. */
export function openBesideFromPalette(
  chat: Pick<Chat, 'jid' | 'name' | 'kind' | 'archived'>,
  event: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean } | undefined,
  platform: AppPlatform,
): boolean {
  if (!SPLIT_ENABLED || !paidModifier(event, platform)) return false;
  openBeside(chatSelection(chat));
  return true;
}
