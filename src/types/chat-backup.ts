/** Copia de los chats que se puede restaurar; sin rutas ni cuenta. */
export interface ChatBackupStatus {
  /** Segundos Unix. */
  created_at: number;
  bytes: number;
}

/** Resultado de una restauración, informado una vez con `ready`. */
export type RestoreOutcome = 'done' | 'failed';
