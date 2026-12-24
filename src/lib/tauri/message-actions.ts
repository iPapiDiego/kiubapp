import { invoke } from '@tauri-apps/api/core';
import type {
  ChatPermissions, DeleteMessageParams, EditMessageParams, MessageInfo, MessageInfoParams, PinMessageParams,
} from '../../types/message-actions';

export const waEditMessage = (params: EditMessageParams): Promise<void> => invoke('wa_edit_message', { params });
export const waDeleteMessage = (params: DeleteMessageParams): Promise<void> => invoke('wa_delete_message', { params });
export const waPinMessage = (params: PinMessageParams): Promise<void> => invoke('wa_pin_message', { params });
export const waMessageInfo = (params: MessageInfoParams): Promise<MessageInfo> => invoke('wa_message_info', { params });
export const waChatPermissions = (chatJid: string): Promise<ChatPermissions> =>
  invoke('wa_chat_permissions', { chatJid });
