import { invoke } from '@tauri-apps/api/core';
import type { NewChatAction, NewChatResult } from '../../types/new-chat';

/** La comprobación de red solo ocurre con action lookup. */
export const waNewChat = (action: NewChatAction, input = ''): Promise<NewChatResult> =>
  invoke('wa_new_chat', { params: { action, input } });
