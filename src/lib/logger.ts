/**
 * Logger ligero para frontend.
 * No registrar cookies, tokens, contenido de mensajes ni rutas privadas.
 */
export const logger = {
  info(message: string): void {
    console.info(`[whatsapp-app] ${message}`);
  },
  warn(message: string): void {
    console.warn(`[whatsapp-app] ${message}`);
  },
  error(message: string): void {
    console.error(`[whatsapp-app] ${message}`);
  },
};
