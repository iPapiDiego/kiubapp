/** Non-sensitive state returned by the local lock service. */
export interface LockStatus {
  enabled: boolean;
  locked: boolean;
  timeoutMinutes: number;
  retryAfterSeconds: number;
  /** El llavero del sistema no respondió; la app sigue bloqueada y ofrece reintentar. */
  keyringUnavailable?: boolean;
}
