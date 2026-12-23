import type { LogoutResult } from '../types';

/** Subconjunto del botón que cambia mientras se cierra la sesión. */
export interface LogoutButton {
  disabled: boolean;
  textContent: string | null;
}

export const LOGOUT_BUSY_TEXT = 'Cerrando sesión…';

/** Rust entrega la causa como texto sin datos sensibles. */
export function logoutErrorMessage(error: unknown): string {
  return typeof error === 'string' && error ? error : 'No se pudo cerrar la sesión.';
}

const running = new WeakSet<LogoutButton>();

/** Ejecuta un solo cierre por botón. Devuelve el texto a mostrar, o null si ya había uno. */
export async function runLogout(
  button: LogoutButton,
  logout: () => Promise<LogoutResult>,
): Promise<string | null> {
  if (running.has(button)) return null;
  running.add(button);
  const label = button.textContent;
  button.disabled = true;
  button.textContent = LOGOUT_BUSY_TEXT;
  try {
    const result = await logout();
    return result.cleared ? 'Sesión y datos locales eliminados.' : 'Operación cancelada.';
  } catch (error) {
    return logoutErrorMessage(error);
  } finally {
    button.disabled = false;
    button.textContent = label;
    running.delete(button);
  }
}
