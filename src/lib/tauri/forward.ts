import { invoke } from '@tauri-apps/api/core';
import type { ForwardParams, ForwardResult, ShareAnchor } from '../../types/forward';
import { isTauriRuntime } from '../platform';

/** Reenvía a 1–5 chats. En la demo no sale nada: todos los destinos responden bien. */
export const waForward = async (params: ForwardParams): Promise<ForwardResult> => isTauriRuntime()
  ? invoke('wa_forward', { params })
  : { results: params.targets.map(({ chat_jid }) => ({ chat_jid, ok: true })) };
/** Grupos donde no se puede escribir. */
export const waForwardBlocked = async (): Promise<{ jids: string[] }> => isTauriRuntime()
  ? invoke('wa_forward_blocked')
  : { jids: [] };
export const waCopyImage = (chatJid: string, messageId: string): Promise<void> =>
  invoke('wa_copy_image', { chatJid, messageId });
export const waShareMedia = (chatJid: string, messageId: string, anchor: ShareAnchor, fileName: string | null): Promise<void> =>
  invoke('wa_share_media', { chatJid, messageId, anchor, fileName });
