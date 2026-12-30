/** Tipos y códigos cerrados del informe de fallos (C7). */

export const FAILURE_CODES = [
  'other',
  'bridge_unavailable',
  'bridge_timeout',
  'bridge_rejected',
  'bridge_unsupported',
  'media_gone',
  'media_phone_unreachable',
  'media_unsupported_format',
  'media_too_large',
  'media_offline',
  'local_delete_failed',
  'key',
  'key_missing',
  'keyring_unavailable',
  'key_invalid',
  'no_space',
  'corrupt',
  'conflict',
  'busy',
  'backup_failed',
  'restore_failed',
  'storage_start_over_failed',
  'updater_unconfigured',
  'updater_no_token',
  'updater_token_invalid',
  'updater_unauthorized',
  'updater_forbidden',
  'updater_rate_limited',
  'updater_not_found',
  'updater_offline',
  'updater_invalid_signature',
  'updater_no_space',
  'updater_development',
  'updater_not_newer',
  'updater_deb_manual',
  'updater_locked',
  'updater_keyring',
  'updater_invalid_data',
  'updater_install_failed',
  'updater_auth_dismissed',
  'updater_auth_unavailable',
  'updater_package_busy',
  'updater_dependency_missing',
  'updater_package_mismatch',
  'updater_not_ready',
  'updater_busy',
  'updater_not_writable',
] as const;

export type FailureCode = (typeof FAILURE_CODES)[number];

/** Solo texto generado por Rust y su identificador opaco; no se reenvía texto. */
export interface FailureReport {
  id: string;
  text: string;
}

/** Valida cualquier valor de la interfaz contra la lista cerrada. */
export function normalizeFailureCode(value: unknown): FailureCode {
  return typeof value === 'string' && (FAILURE_CODES as readonly string[]).includes(value)
    ? (value as FailureCode)
    : 'other';
}
