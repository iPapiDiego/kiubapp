/** Mensajes en español y clasificación de los códigos `updater_*`. */

const ERROR_MESSAGES: Record<string, string> = {
  updater_unconfigured: 'Aún no configurada: falta la clave pública de actualizaciones.',
  updater_no_token:
    'El repositorio es privado o todavía no hay ninguna versión publicada. Si es privado, configura el permiso de GitHub.',
  updater_rate_limited:
    'GitHub ha limitado las consultas desde tu red. No es un problema de permiso; inténtalo más tarde.',
  updater_token_invalid: 'El formato del permiso de GitHub no es válido.',
  updater_unauthorized: 'El permiso de GitHub ha caducado o no es válido.',
  updater_forbidden:
    'El permiso de GitHub no tiene acceso a este repositorio (necesita Contents: read).',
  updater_not_found: 'No se encontró ninguna versión publicada.',
  updater_offline: 'Sin conexión. Comprueba tu conexión a Internet e inténtalo de nuevo.',
  updater_invalid_signature:
    'La firma de la actualización no es válida; no se instalará.',
  updater_no_space: 'No hay espacio suficiente para descargar e instalar la actualización.',
  updater_development: 'No se puede instalar desde el modo de desarrollo.',
  updater_not_newer: 'Ya tienes la última versión disponible.',
  updater_deb_manual: 'Esta instalación no se actualiza sola. Instala el paquete nuevo.',
  updater_locked: 'La aplicación está bloqueada.',
  updater_keyring: 'No se pudo acceder al llavero del sistema.',
  updater_invalid_data: 'La respuesta de la actualización no es válida.',
  updater_install_failed: 'No se pudo instalar la actualización.',
  updater_auth_unavailable: 'No se pudo solicitar autorización. Comprueba que polkit esté disponible.',
  updater_dependency_missing: 'Faltan dependencias. Actualiza el sistema y vuelve a intentarlo.',
  updater_package_busy: 'El gestor de paquetes está ocupado. Espera y vuelve a intentarlo.',
  updater_package_mismatch: 'El paquete no corresponde a esta aplicación o arquitectura.',
  updater_not_ready: 'No hay ninguna actualización instalada lista para reiniciar.',
  updater_busy: 'Hay una operación en curso. Inténtalo cuando termine.',
};

const RETRYABLE = new Set([
  'updater_auth_unavailable',
  'updater_dependency_missing',
  'updater_package_busy',
  'updater_package_mismatch',
  'updater_offline',
  'updater_unauthorized',
  'updater_forbidden',
  'updater_invalid_signature',
  'updater_no_space',
  'updater_invalid_data',
  'updater_install_failed',
  'updater_not_found',
  'updater_busy',
  'updater_rate_limited',
]);

export function updaterErrorCode(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error instanceof Error) return error.message.trim();
  return '';
}

/** Mensaje claro y sin datos sensibles para cada código del actualizador. */
export function updaterErrorMessage(error: unknown): string {
  const code = updaterErrorCode(error);
  return ERROR_MESSAGES[code] ?? 'No se pudo completar la operación.';
}

export function isRetryableUpdaterError(code: string): boolean {
  return RETRYABLE.has(code);
}

/** Repositorio privado sin permiso y sin clave pública son avisos neutros, no errores. */
export function isNeutralUpdaterNotice(code: string): boolean {
  return code === 'updater_unconfigured' || code === 'updater_no_token';
}
