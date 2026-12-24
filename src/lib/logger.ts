/**
 * Logger ligero para frontend.
 * No registrar cookies, tokens, contenido de mensajes ni rutas privadas.
 */
export const logger = {
  info(message: string): void {
    console.info(`[kiubapp] ${message}`);
  },
  warn(message: string): void {
    console.warn(`[kiubapp] ${message}`);
  },
  error(message: string): void {
    console.error(`[kiubapp] ${message}`);
  },
};
