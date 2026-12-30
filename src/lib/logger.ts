import { isTauriRuntime } from './platform';
import { recordFailure } from './tauri/failure-report';
import { normalizeFailureCode } from '../types/failure-report';

/**
 * Logger ligero para frontend.
 * No registrar cookies, tokens, contenido de mensajes ni rutas privadas.
 * En la app de escritorio, los errores se registran como código cerrado para
 * el informe de fallos; nunca se envía el mensaje ni texto libre.
 */
export function logFailureCode(message: string): string {
  return normalizeFailureCode(message);
}

export const logger = {
  info(message: string): void {
    console.info(`[kiubapp] ${message}`);
  },
  warn(message: string): void {
    console.warn(`[kiubapp] ${message}`);
  },
  error(message: string): void {
    console.error(`[kiubapp] ${message}`);
    if (isTauriRuntime()) {
      void recordFailure(logFailureCode(message)).catch(() => {
        // El registro del informe nunca rompe ni cambia el log de consola.
      });
    }
  },
};
