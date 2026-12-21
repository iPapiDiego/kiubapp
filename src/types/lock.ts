/** Non-sensitive state returned by the local lock service. */
export interface LockStatus {
  enabled: boolean;
  locked: boolean;
  timeoutMinutes: number;
  retryAfterSeconds: number;
}
