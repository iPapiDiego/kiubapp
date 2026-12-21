/** Secciones disponibles mediante los controles nativos de WhatsApp Web. */
export type WhatsAppSection = 'chats' | 'calls' | 'status' | 'channels' | 'communities' | 'media' | 'archived' | 'starred' | 'profile' | 'whatsapp-settings';
/** Panel seleccionado en el shell. */
export type ShellPanel = 'whatsapp' | 'settings';
export interface PanelChanged { panel: ShellPanel }
/** Scheme resuelto de un tema (`light`/`dark`) o `system` para seguir al SO. */
export type WindowTheme = 'light' | 'dark' | 'system';
/** Lista cerrada de materiales nativos de macOS. */
export type WindowMaterial = 'none' | 'under-window' | 'sidebar' | 'hud' | 'popover' | 'menu' | 'under-page' | 'sheet' | 'titlebar' | 'window-background' | 'content-background' | 'tooltip' | 'full-screen-ui';

/** Porcentaje entero validado por el backend, entre 0 y 100. */
export type WindowTransparency = number;
