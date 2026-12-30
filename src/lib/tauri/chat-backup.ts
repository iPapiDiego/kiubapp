import { invoke } from '@tauri-apps/api/core';
import type { ChatBackupStatus } from '../../types/chat-backup';

/** Copia restaurable de la cuenta actual, o `null`. */
export const waBackupStatus = (): Promise<ChatBackupStatus | null> => invoke('wa_backup_status');
/** Pide restaurar la copia tras la confirmación nativa. */
export const waBackupRestore = (): Promise<void> => invoke('wa_backup_restore');
/** «Abrir sin copia», solo con `backup_failed` o `no_space`. */
export const waBackupSkip = (): Promise<void> => invoke('wa_backup_skip');
