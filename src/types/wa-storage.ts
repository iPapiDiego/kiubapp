/** Estado del almacenamiento local y causa de una interrupción recuperable. */
export type WaStorageCode =
  | 'key'
  | 'key_missing'
  | 'keyring_unavailable'
  | 'key_invalid'
  | 'no_space'
  | 'backup_failed'
  | 'corrupt'
  | 'conflict'
  | 'busy'
  | 'other';
export interface WaStorageState {
  phase: 'starting' | 'migrating' | 'ready' | 'error' | 'key_error';
  code?: WaStorageCode;
  restore?: 'done' | 'failed';
}
