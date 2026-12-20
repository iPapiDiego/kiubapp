import { invoke } from '@tauri-apps/api/core';
import type { WhatsAppConfig } from '../../types';

/** Obtiene la configuración segura para cargar WhatsApp Web. */
export async function getWhatsAppConfig(): Promise<WhatsAppConfig> {
  return invoke<WhatsAppConfig>('get_whatsapp_config');
}

/** Verifica desde el backend si una URL pertenece a un dominio oficial permitido. */
export async function isAllowedWhatsAppUrl(url: string): Promise<boolean> {
  return invoke<boolean>('is_allowed_whatsapp_url', { url });
}
