import { invoke } from '@tauri-apps/api/core';
import type { ShellPanel, WhatsAppSection } from '../../types/shell';

/** Solicita pulsar una sección conocida de WhatsApp Web. */
export function whatsappNavigate(section: WhatsAppSection): Promise<void> {
  return invoke('whatsapp_navigate', { section });
}
/** Selecciona el panel visible del shell. */
export function showPanel(panel: ShellPanel): Promise<void> {
  return invoke('show_panel', { panel });
}
