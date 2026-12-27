import { invoke } from '@tauri-apps/api/core';
import type { ExportCachedPhoto } from '../../types/export';

/**
 * Busca una foto ya presente en la caché local (vista previa reducida u
 * original) y devuelve su URL local. Nunca descarga ni pide nada al sidecar:
 * si no está en disco devuelve null.
 */
export const exportPhotoCached = (
  chatJid: string,
  messageId: string,
  mime: string,
): Promise<ExportCachedPhoto | null> =>
  invoke<ExportCachedPhoto | null>('export_photo_cached', { chatJid, messageId, mime });
