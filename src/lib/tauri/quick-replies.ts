import { invoke } from '@tauri-apps/api/core';
import type { QuickReply, QuickReplySaveParams } from '../../types/quick-replies';

/** Lista las frases rápidas en su orden guardado; falla con la app bloqueada. */
export const quickRepliesList = (): Promise<QuickReply[]> => invoke('wa_quick_replies_list');

/** Crea una frase o guarda los cambios de una existente. */
export const quickReplySave = (params: QuickReplySaveParams): Promise<QuickReply> =>
  invoke('wa_quick_reply_save', { params });

/** Borra una frase rápida por identificador. */
export const quickReplyDelete = (id: string): Promise<void> =>
  invoke('wa_quick_reply_delete', { id });

/** Aplica el orden completo de las frases guardadas. */
export const quickReplyOrder = (ids: string[]): Promise<void> =>
  invoke('wa_quick_reply_order', { ids });
