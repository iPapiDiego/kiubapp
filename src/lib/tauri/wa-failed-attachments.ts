import { invoke } from '@tauri-apps/api/core';
import type { FailedAttachment } from '../../types/failed-attachments';
/** Recupera copias de un único chat, sin exponer rutas. */
export const waFailedAttachments = (chatJid: string): Promise<FailedAttachment[]> => invoke('wa_failed_attachments', { chatJid });
