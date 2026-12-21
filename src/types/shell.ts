/** Secciones disponibles mediante los controles nativos de WhatsApp Web. */
export type WhatsAppSection = 'chats' | 'calls' | 'status' | 'channels' | 'communities' | 'media' | 'archived' | 'starred' | 'profile' | 'whatsapp-settings';
/** Panel seleccionado en el shell. */
export type ShellPanel = 'whatsapp' | 'settings';
export interface PanelChanged { panel: ShellPanel }
